# Building KnightMarket for the stores

## Android (Google Play)

1. Create an upload keystore once and keep it somewhere safe (not in the repo):

   ```bash
   keytool -genkey -v -keystore ~/upload-keystore.jks -keyalg RSA -keysize 2048 -validity 10000 -alias upload
   ```

2. Copy `android/key.properties.example` to `android/key.properties` and fill in the passwords
   and the keystore path (`~/...`, absolute, or relative to `android/`). `key.properties`, `*.jks` and `*.keystore` are git-ignored.

3. Build the bundle (the server must be HTTPS):

   ```bash
   flutter build appbundle --release --dart-define=API_URL=https://your-api-host
   ```

   If `key.properties` is missing, `bundleRelease` stops with an error. Other release
   builds (APK, `flutter run --release`) fall back to the debug key with a warning.

4. Bump `version:` in `pubspec.yaml` (e.g. `1.0.1+2`) before every upload. The number after
   `+` is the Play version code and must always go up.

Turn on Play App Signing in Play Console when you upload the first bundle, so Google holds
the final app signing key and a lost upload key can be reset.

## iOS (App Store)

Needs a Mac with Xcode, Flutter 3.47 or newer, and an Apple Developer account.

1. Open `ios/Runner.xcworkspace` in Xcode. Under Runner > Signing & Capabilities, pick your team.
   The bundle id is `com.knightmarket.app`; change it there if that id is taken.
2. Build:

   ```bash
   flutter build ipa --release --dart-define=API_URL=https://your-api-host
   ```

3. Upload `build/ios/ipa/*.ipa` with Transporter or Xcode's Organizer.

Permission prompts (location, photos, camera) are worded in `ios/Runner/Info.plist`.

## Still needed before submitting

- A real app icon (the launcher icon is still Flutter's default). The
  [`flutter_launcher_icons`](https://pub.dev/packages/flutter_launcher_icons) package can
  generate every size from one 1024x1024 PNG.
- Privacy policy URL and the store listing's data safety / privacy answers.
