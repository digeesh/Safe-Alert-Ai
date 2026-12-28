# SafeAlert native apps

The Android and Windows apps are native shells for the hosted SafeAlert web application at https://safealert-ai-8bt0.onrender.com/. They require internet access. The emergency dialer is also available from the native toolbar. Calls require a compatible calling application and user action.

## Android

Download `SafeAlert-Android.apk` from the latest GitHub Release. Android 8.0 or later is required. Android may ask for permission to install apps from the browser or file manager. Only install the APK from the repository's Releases page. Location permissions are requested when the website asks for location. Use the native Voice input button during an active SOS session to use the device speech recognizer.

Build locally with JDK 17, Android SDK 35 and Gradle 8.9

```sh
gradle -p native/android :app:assembleDebug
```

For a release build set `ANDROID_KEYSTORE_PATH` and `ANDROID_KEYSTORE_PASSWORD`. The PKCS#12 keystore must contain the `safealert` key alias. Keep the signing key private and backed up. Android updates must be signed with the same key and have a higher version code.

## Windows

Download `SafeAlert-Windows-x64.exe` from the latest GitHub Release. It targets 64-bit Windows and includes the .NET runtime. Microsoft Edge WebView2 Runtime is required. Windows may display a SmartScreen warning because the executable has no commercial Authenticode signature. Review the repository and release before running it.

Build locally with the .NET 8 SDK

```powershell
dotnet publish native/windows/SafeAlert.Desktop.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeAllContentForSelfExtract=true -p:EnableCompressionInSingleFile=true
```

## Releases

The GitHub Actions workflow builds both apps when native sources change on main. It publishes binaries to GitHub Releases. Android signing uses the repository Actions secrets `SAFEALERT_ANDROID_KEYSTORE` (base64 PKCS#12) and `SAFEALERT_ANDROID_PASSWORD`. Never commit the private key or password.

The hosted service uses local accounts. Automatic SMS requires Twilio configuration and verified contacts. WhatsApp and device SMS open a message composer for the user to send a tracking link.

The Android app can continue SOS location sharing in a foreground service while WhatsApp is open. Allow location and notification permissions. An ongoing notification provides a Stop sharing action. Windows and browser tracking require the page to remain active. No app automatically dispatches police.
