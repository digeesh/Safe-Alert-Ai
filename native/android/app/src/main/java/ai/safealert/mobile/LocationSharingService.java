package ai.safealert.mobile;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;
import android.os.SystemClock;
import org.json.JSONObject;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Foreground service active only during an explicitly started SOS session. */
public class LocationSharingService extends Service implements LocationListener {
    private static final String CHANNEL = "safealert_location";
    private static final String BASE = "https://safealert-ai-8bt0.onrender.com";
    private final ExecutorService network = Executors.newSingleThreadExecutor();
    private LocationManager locations;
    private String session, token;
    private long lastSent;
    private boolean stopping;
    private final android.os.Handler handler = new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable expire = () -> { stopUpdates(); stopSelf(); };

    @Override public void onCreate() {
        super.onCreate();
        locations = (LocationManager) getSystemService(LOCATION_SERVICE);
        NotificationManager manager = getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Live location sharing", NotificationManager.IMPORTANCE_LOW));
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) { stopSelf(); return START_NOT_STICKY; }
        if ("stop".equals(intent.getAction())) {
            stopUpdates();
            sendBroadcast(new Intent("ai.safealert.mobile.LOCATION_STOPPED").setPackage(getPackageName()));
            if (session != null && token != null) {
                String sid = session, access = token;
                network.execute(() -> {
                    int result = post("/api/location-stop", sid, access, null);
                    if (result != 200 && result != 409)
                        handler.post(() -> android.widget.Toast.makeText(this, "Could not end the server session. Open SafeAlert to end SOS.", android.widget.Toast.LENGTH_LONG).show());
                    stopSelf();
                });
            } else stopSelf();
            return START_NOT_STICKY;
        }
        String sid = intent.getStringExtra("session"), access = intent.getStringExtra("token");
        long remaining = intent.getLongExtra("seconds", 0) * 1000;
        if (sid == null || !sid.matches("[a-f0-9]{32}") || access == null || !access.matches("[a-f0-9]{64}") || remaining <= 0) {
            stopSelf(); return START_NOT_STICKY;
        }
        handler.removeCallbacks(expire);
        handler.postDelayed(expire, Math.min(remaining, 3600000));
        session = sid; token = access; stopping = false;
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openApp = PendingIntent.getActivity(this, 1, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PendingIntent stop = PendingIntent.getService(this, 2, new Intent(this, LocationSharingService.class).setAction("stop"),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification notification = new Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.mark).setContentTitle("SafeAlert live location")
            .setContentText("Sharing your location for this SOS session")
            .setOngoing(true).setContentIntent(openApp)
            .addAction(new Notification.Action.Builder(null, "Stop sharing", stop).build()).build();
        try {
            startForeground(41, notification);
            locations.removeUpdates(this);
            boolean fine = checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
            boolean coarse = checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
            if (!fine && !coarse) { stopSelf(); return START_NOT_STICKY; }
            if (fine && locations.isProviderEnabled(LocationManager.GPS_PROVIDER))
                locations.requestLocationUpdates(LocationManager.GPS_PROVIDER, 15000, 0, this);
            if (locations.isProviderEnabled(LocationManager.NETWORK_PROVIDER))
                locations.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 15000, 0, this);
        } catch (Exception ex) { stopSelf(); }
        return START_NOT_STICKY;
    }

    @Override public void onLocationChanged(Location location) {
        long elapsed = SystemClock.elapsedRealtime();
        if (stopping || session == null || token == null || elapsed - lastSent < 15000) return;
        if (Build.VERSION.SDK_INT >= 17 && SystemClock.elapsedRealtimeNanos() - location.getElapsedRealtimeNanos() > 60000000000L) return;
        lastSent = elapsed;
        String sid = session, access = token;
        Location copy = new Location(location);
        network.execute(() -> {
            int status = post("/api/location-update", sid, access, copy);
            if (status == 401 || status == 404 || status == 409) {
                new android.os.Handler(getMainLooper()).post(() -> { stopUpdates(); stopSelf(); });
            }
        });
    }

    private int post(String path, String sid, String access, Location loc) {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(BASE + path).openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(8000); connection.setReadTimeout(8000);
            connection.setRequestMethod("POST"); connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setRequestProperty("Authorization", "Bearer " + access);
            JSONObject data = new JSONObject().put("session_id", sid);
            if (loc != null) data.put("lat", loc.getLatitude()).put("lon", loc.getLongitude())
                .put("accuracy", loc.hasAccuracy() ? loc.getAccuracy() : 1000);
            try (OutputStream out = connection.getOutputStream()) {
                out.write(data.toString().getBytes(StandardCharsets.UTF_8));
            }
            return connection.getResponseCode();
        } catch (Exception ex) { return 0; }
        finally { if (connection != null) connection.disconnect(); }
    }

    private void stopUpdates() {
        stopping = true;
        handler.removeCallbacks(expire);
        if (locations != null) {
            try { locations.removeUpdates(this); } catch (SecurityException ignored) { }
        }
        stopForeground(STOP_FOREGROUND_REMOVE);
    }
    @Override public void onDestroy() { stopUpdates(); network.shutdown(); super.onDestroy(); }
    @Override public IBinder onBind(Intent intent) { return null; }
    @Override public void onStatusChanged(String provider, int status, Bundle extras) { }
    @Override public void onProviderEnabled(String provider) { }
    @Override public void onProviderDisabled(String provider) { }
}
