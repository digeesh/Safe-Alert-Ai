package ai.safealert.mobile;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.MotionEvent;
import android.speech.RecognizerIntent;
import android.view.View;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.Toast;
import org.json.JSONObject;
import java.util.ArrayList;

public class MainActivity extends Activity {
    private static final String HOST = "safealert-ai-8bt0.onrender.com";
    private static final String HOME = "https://" + HOST + "/";
    private static final int LOCATION = 10, AUDIO = 11, VOICE = 12;
    private WebView web;
    private GeolocationPermissions.Callback locationCallback;
    private String locationOrigin;
    private PermissionRequest audioRequest;
    private long lastTouch;

    private boolean trusted(Uri uri) {
        return "https".equalsIgnoreCase(uri.getScheme()) && HOST.equalsIgnoreCase(uri.getHost())
            && (uri.getPort() == -1 || uri.getPort() == 443);
    }
    private boolean granted(String permission) {
        return checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }
    private void message(String text) {
        Toast.makeText(this, text, Toast.LENGTH_LONG).show();
    }
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        LinearLayout bar = new LinearLayout(this);
        bar.setBackgroundColor(0xff071426);
        Button dial = new Button(this);
        dial.setText("Emergency dialer");
        dial.setOnClickListener(v -> openExternal(Uri.parse("tel:")));
        bar.addView(dial, new LinearLayout.LayoutParams(0, -2, 1));
        Button voice = new Button(this);
        voice.setText("Voice input");
        voice.setOnClickListener(v -> startVoice());
        bar.addView(voice, new LinearLayout.LayoutParams(0, -2, 1));
        Button reload = new Button(this);
        reload.setText("Reload");
        reload.setOnClickListener(v -> web.loadUrl(HOME));
        bar.addView(reload, new LinearLayout.LayoutParams(0, -2, 1));
        layout.addView(bar);
        web = new WebView(this);
        layout.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(layout);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setUserAgentString(settings.getUserAgentString() + " SafeAlertAndroid/2");
        settings.setDomStorageEnabled(true);
        settings.setGeolocationEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setOnTouchListener((v, event) -> {
            if (event.getActionMasked() == MotionEvent.ACTION_UP) lastTouch = SystemClock.elapsedRealtime();
            return false;
        });
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (!request.isForMainFrame()) return !"https".equalsIgnoreCase(uri.getScheme());
                if (trusted(uri) && "/native-dial".equals(uri.getPath())) {
                    String number = uri.getQueryParameter("number");
                    if (trusted(Uri.parse(view.getUrl() == null ? "" : view.getUrl())) &&
                        (request.hasGesture() || SystemClock.elapsedRealtime() - lastTouch < 1500)) {
                        if (number != null && number.matches("\\+?\\d{2,17}"))
                            openExternal(Uri.fromParts("tel", number, null));
                        else message("Enter a valid local emergency number.");
                    }
                    return true;
                }
                if (trusted(uri)) return false;
                if (request.hasGesture()) openExternal(uri);
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                if (!trusted(Uri.parse(origin))) { callback.invoke(origin, false, false); return; }
                if (granted(Manifest.permission.ACCESS_COARSE_LOCATION) || granted(Manifest.permission.ACCESS_FINE_LOCATION)) {
                    callback.invoke(origin, true, false); return;
                }
                locationOrigin = origin;
                locationCallback = callback;
                requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, LOCATION);
            }
            @Override public void onPermissionRequest(PermissionRequest request) {
                runOnUiThread(() -> {
                    boolean audio = false;
                    for (String r : request.getResources()) if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) audio = true;
                    if (!trusted(request.getOrigin()) || !audio) { request.deny(); return; }
                    if (granted(Manifest.permission.RECORD_AUDIO)) {
                        request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE}); return;
                    }
                    audioRequest = request;
                    requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, AUDIO);
                });
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest request) {
                if (audioRequest == request) audioRequest = null;
            }
        });
        if (state == null || web.restoreState(state) == null) web.loadUrl(HOME);
    }
    private void openExternal(Uri uri) {
        String scheme = uri.getScheme();
        if (!"tel".equalsIgnoreCase(scheme) && !"https".equalsIgnoreCase(scheme) && !"mailto".equalsIgnoreCase(scheme)) return;
        try {
            startActivity(new Intent("tel".equalsIgnoreCase(scheme) ? Intent.ACTION_DIAL : Intent.ACTION_VIEW, uri));
        } catch (Exception ex) {
            message("No calling or browser app is available. Open your phone dialer directly.");
        }
    }
    private void startVoice() {
        web.evaluateJavascript("!!document.getElementById('description')", value -> {
            if (!"true".equals(value)) { message("Open an SOS session to enter a description first."); return; }
            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            try { startActivityForResult(intent, VOICE); }
            catch (Exception ex) { message("Speech input is unavailable. Type your description instead."); }
        });
    }
    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == VOICE && result == RESULT_OK && data != null) {
            ArrayList<String> results = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
            if (results != null && !results.isEmpty()) {
                String text = JSONObject.quote(results.get(0));
                web.evaluateJavascript("(()=>{const e=document.getElementById('description');if(e){e.value=(e.value+' '+"
                    + text + ").trim().slice(0,1000);e.dispatchEvent(new Event('input',{bubbles:true}));}})()", null);
            }
        }
    }
    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == LOCATION && locationCallback != null) {
            locationCallback.invoke(locationOrigin, granted(Manifest.permission.ACCESS_COARSE_LOCATION)
                || granted(Manifest.permission.ACCESS_FINE_LOCATION), false);
            locationCallback = null;
        }
        if (code == AUDIO && audioRequest != null) {
            if (granted(Manifest.permission.RECORD_AUDIO)) audioRequest.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
            else audioRequest.deny();
            audioRequest = null;
        }
    }
    @Override protected void onSaveInstanceState(Bundle out) { super.onSaveInstanceState(out); web.saveState(out); }
    @Override public void onBackPressed() { if (web.canGoBack()) web.goBack(); else super.onBackPressed(); }
}
