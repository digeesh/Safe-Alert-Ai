# SafeAlert AI

One Alert. Faster Help. Safer Lives.

## Live website and app downloads

- [Open SafeAlert AI](https://safealert-ai-8bt0.onrender.com)
- [Download Android APK](https://github.com/digeesh/Safe-Alert-Ai/releases/latest/download/SafeAlert-Android.apk)
- [Download Windows x64 EXE](https://github.com/digeesh/Safe-Alert-Ai/releases/latest/download/SafeAlert-Windows-x64.exe)
- [Latest release notes](https://github.com/digeesh/Safe-Alert-Ai/releases/latest)

## Share live location

1. Add a phone number in **Contacts** and select **Set as SOS contact**.
2. Press **SOS**, then allow location access. On Android, also allow notifications to enable background location sharing.
3. Choose **Share via WhatsApp** or **Send SMS** in the live location panel. Review the recipient and message, then tap Send in the messaging app.
4. The recipient opens the tracking link to see updates. End SOS to revoke the link. Android also provides **Stop sharing** in the location notification.

WhatsApp sharing opens a chat with a live SafeAlert tracking link. It does not activate WhatsApp's built-in live-location feature or send a message automatically. Anyone with the link can view the location until the session ends or expires after one hour. Browser and Windows location updates require the page to remain active. Android background sharing requires the updated APK and the permissions above.

The apps require internet access. Windows requires WebView2 Runtime. See [native app instructions](native/README.md) for requirements and build details.

SafeAlert is a responsive emergency-assistance web application with a Flask API, a supervised text classifier, contact management, a live location workspace and an emergency dial pad. The landing artwork is cropped from the supplied reference image.

## Start locally

Install Python 3.11–3.13. From this project directory, run:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
.\.venv\Scripts\python.exe backend/app.py
```

On macOS or Linux, use `python3 -m venv .venv` and `.venv/bin/python` for the last two commands. Open **http://127.0.0.1:5000**. Set `APP_MODE=local` to use local accounts without demo shortcuts. Register, add a contact in Contacts, and select **Set as SOS contact**. Press SOS to open the calling app for that number and start an SOS session. Confirm the call in the device calling app. The first contact is selected by default.

The default development mode is demo. Demo verification simulates SMS. Device calling works in either mode. SMS in local or Firebase mode requires the Twilio configuration below.

The browser requests location permission when SOS starts. Localhost supports geolocation in modern browsers. Other devices need an HTTPS deployment for location and microphone access. A phone, tablet or laptop can use the same responsive website. The `tel:` link opens the device's configured calling application when available. Choose the correct region or enter the local emergency number. The nearby-police search opens Google Maps and uses the latest coordinates when available.

## What works

- Responsive landing page, dark and light themes, keyboard focus, reduced-motion support and mouse-responsive hero lighting.
- Registration and login, profile, trusted contacts, verification, history and role-restricted administration.
- SOS opens the calling app for the selected contact and requests a session. Repeated activation returns the existing active session. The device may require call confirmation.
- Location uses browser permission and live updates while the page runs. Tracking links expire after one hour and are revoked when the session ends.
- Optional browser speech recognition fills the text description. Typed input works when speech recognition is unavailable.
- A TF-IDF and logistic regression classifier suggests a category using a small illustrative training set. Users can correct it. It provides no medical diagnosis or calibrated confidence.
- SMS submission and delivery statuses are separate. Demo mode simulates submission. Live SMS requires the configuration below.
- Device SMS and WhatsApp composers work without Twilio. Automatic server SMS requires verified contacts and the Twilio settings below.

## Configure Firebase

1. Create a Firebase project. Enable **Authentication → Email/Password** and create a **Realtime Database**.
2. Apply `firebase.rules.json` to the database. Browser clients have no direct database access. The Flask server accesses data using the Admin SDK and enforces ownership.
3. Register a web app in Firebase and copy its web configuration values into a local `.env` copied from `.env.example`.
4. Set `APP_MODE=firebase`, a long random `SECRET_KEY`, `FIREBASE_DATABASE_URL`, `FIREBASE_WEB_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_PROJECT_ID` and `FIREBASE_APP_ID`.
5. Set `GOOGLE_APPLICATION_CREDENTIALS` to the path of a service-account JSON file with appropriate database access. Keep it outside the project and out of source control. Enable your deployment domain in Firebase Authentication's authorized domains.
6. Restart the server. Firebase ID tokens are verified by the backend. For admin access, set the Firebase custom claim `admin: true` using a trusted Admin SDK environment, then sign in again or refresh the user's ID token. The admin view exposes aggregate statistics, not user locations.

Example custom claim setup in a trusted Python environment

```python
import firebase_admin
from firebase_admin import auth
firebase_admin.initialize_app()
auth.set_custom_user_claims("FIREBASE_USER_UID", {"admin": True})
```

## Configure SMS

Create a Twilio account, a messaging-enabled sender and a Verify service. In `.env`, set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, `TWILIO_VERIFY_SERVICE_SID` and `PUBLIC_BASE_URL` to the public HTTPS origin of the deployment. Verify sends a code to the contact's phone. The contact must agree to receive the code and provide it to the account owner. Only verified contacts receive SOS messages. The callback endpoint validates Twilio signatures and updates delivery status. Carrier rules, sender registration, geographic permissions and costs apply. Live messages can incur charges.

Never commit credentials or put service secrets in frontend code. Without the live configuration, use demo mode. In Firebase mode, missing SMS settings cause a visible submission failure.

## Deployment and limitations

For a hosted deployment, use a production WSGI server behind an HTTPS reverse proxy. For example, from `backend` with the virtual environment activated

```powershell
waitress-serve --listen=127.0.0.1:8000 app:app
```

Configure the proxy to preserve the public Host header and route all requests to the WSGI server. Set `PUBLIC_BASE_URL` to the exact HTTPS origin for tracking and signed SMS callbacks. A local network HTTP address generally does not grant mobile browsers location access.

The dial pad opens a calling app. SafeAlert cannot automatically call or dispatch police, guarantee a response, or identify an official local dispatch endpoint. Call the appropriate emergency number directly in an emergency. The Google Maps view and search share coordinates with Google when location is displayed or searched.

Tracking links are bearer links. Anyone who receives the link can view the active session until expiry or revocation. Share them only with trusted people. Browser tracking can stop when the page is closed, suspended or offline. Sessions expire after one hour. Ending a session clears its stored coordinates. Expired sessions are cleared on the next read, so schedule retention cleanup for unattended data.

Local and demo modes use SQLite in `backend/safealert.sqlite3`, or the path in `SAFEALERT_DB_PATH`. Render free instances have ephemeral filesystems, so accounts and contacts can be lost on restart or redeploy. Use Firebase mode or provision a persistent disk and set `SAFEALERT_DB_PATH` to a file on that disk for durable storage. Firebase mode stores server-managed records in Realtime Database. This implementation uses an in-process lock, rate limiter and background SMS thread. Run a single application process. Before real-world deployment, replace these with distributed transactions, a shared rate limiter and a durable job queue, and complete a security and emergency-response review. No emergency-service integration has been certified.

## Retention

Set `RETENTION_DAYS` to control how long ended session summaries are retained. Run the following from the project directory to review and confirm deletion of expired links and old ended sessions

```powershell
.\.venv\Scripts\python.exe -m flask --app backend/app.py prune
```

The command asks for confirmation. Schedule an appropriate retention process for profiles, contacts and support messages according to your deployment policy. Take backups only under an appropriate privacy policy.

## Tests

```powershell
.\.venv\Scripts\python.exe -m pytest tests -q
```

The automated tests cover local authentication, authorization, contact verification, SOS idempotency, location validation, tracking revocation and classification. Test live Firebase and Twilio integrations separately in a controlled test project with consenting test numbers. Verify microphone and geolocation permission denial manually on each target browser.

Run the illustrative classifier evaluation with

```powershell
.\.venv\Scripts\python.exe backend/evaluate.py
```

The dialer presets follow official emergency-number guidance from the [Indian Ministry of Home Affairs](https://www.mha.gov.in/scheme/dial-112-emergency-response-support-system-erss), [911.gov](https://www.911.gov/calling-911/), [GOV.UK](https://www.gov.uk/contact-police) and the [European Commission](https://digital-strategy.ec.europa.eu/en/policies/112). Users must confirm their current region.

## Project layout

- `frontend/` contains the responsive HTML, CSS, JavaScript and artwork.
- `backend/app.py` contains the REST API, storage, authentication and notification integration.
- `backend/classifier.py` contains the classifier and illustrative training examples.
- `tests/` contains automated API tests.
- `firebase.rules.json` contains deny-by-default client rules.
