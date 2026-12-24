# Sarecurity Android app

The Android app is a native **WebView** wrapper around `https://feed.sarecurity.uk/`. Version 1.8.0 replaced the Trusted Web Activity host with a WebView so the web app can use Android's on-device **Gemini Nano** through ML Kit GenAI Prompt API / AICore (`NanoBridge` JavaScript bridge). It is intended for personal sideloading (no Play Store listing).

- **Signed APK:** `android/Sarecurity-1.8.12.apk`
- **Package name:** `uk.sarecurity.feed`
- **Version:** 1.8.12 (versionCode 30)
- **Minimum Android:** 8.0 (API 26, required by ML Kit GenAI Prompt API)

## Install on a phone

1. Copy `Sarecurity-1.8.12.apk` to the phone (or use `adb install android/Sarecurity-1.8.12.apk`). If an older version is already installed, installing 1.8.12 over it keeps your data, sign-in and chosen app icon.
2. Open the APK and allow "Install unknown apps" for the file manager or browser when prompted.
3. Launch **Sarecurity** from the app drawer and sign in as usual. The session is kept by the browser, so you stay signed in. On Android 13 and later, allow notifications when the app asks on first launch.

## App icon

Version 1.6.0 (updated through 1.8.12) lets you choose the launcher icon from 25 built-in designs:

- **Classic** - the original dark Sarecurity book icon (the default).
- **Catalonian** - the same folded newspaper shape as the other icons (cream paper, gold fold, red outline) with the red Sagrada Família building inside (folded shape in 1.6.7), matching the web app's Catalonian theme icon.
- **England** - an inverted white folded newspaper with red text blocks, a larger borderless red St George's cross (1/4 of the icon) and the foreground page tick (new in 1.6.3, refined through 1.6.9), matching the England theme icon.
- **One for every colour theme** - the Sarecurity book in each theme's colours (Light, Dark, Brown, Midnight Blue, Forest Green, Ocean Teal, Purple, Rose, Sepia, Terminal Green, Crimson, Nord, Sage, Lavender, Sky, Solar, Falcon, New Black, AMOLED, Christmas, Birthday and Buzz), matching the browser-tab favicons. Christmas uses the gold brand colour from the top-left logo (changed from red in 1.6.2); New Black is slightly lighter from 1.6.3.

There are two ways to open the picker:

- In the web app, open **Settings → General → Android app icon → Change app icon** (`sarecurity://icon`).
- On the phone, long-press the Sarecurity app icon and choose **Change app icon**.

Tap any icon to apply it immediately. The picker (`IconPickerActivity`) enables that icon's `activity-alias` of `SarecurityLauncherActivity` and disables the other aliases using `PackageManager.setComponentEnabledSetting`, so the home screen and app drawer switch to the new icon. The selection is stored in the app's private `sarecurity_native` preferences and re-applied on every launch (`AppIcons.ensure`), so it survives app updates. It is per-device and independent of the web theme. Some launchers refresh the home-screen icon after a few seconds; if yours does not, restart the launcher.

The icon pack is generated from `android/generate-icon-pack.js` (run `node android/generate-icon-pack.js` from the project root). It writes the legacy PNGs, adaptive-icon XML and foregrounds, `res/values/icon_colors.xml`, `res/values/icon_strings.xml`, `AppIcons.java`, and the `activity-alias` block in `AndroidManifest.xml`. The same artwork is written to `public/icons/favicon-<id>.svg` for the web app, where switching colour theme updates the browser-tab favicon to the matching book icon, and to transparent `public/icons/icon-<id>-{192,512}.png` plus `icon-<id>-maskable-{192,512}.png` for installable web app icons chosen in Settings -> General -> Web app icon.

## Android Auto

Version 1.3.0 adds an Android Auto media app (`AutoMediaService`, a Media3 `MediaLibraryService`) so you can listen to your news in the car:

- **Browse:** Latest news, Unread, Alerts, Saved pages, Read later, Starred, and each of your feeds. Selecting an article reads its title, source, summary and AI summary aloud using the phone's text-to-speech engine, then moves on to the next one. Articles start being marked read once they begin playing. Voice search searches your articles.
- **Pair once:** in the web app open **Settings → General → Android Auto → Connect Android Auto**, then tap **Open Sarecurity app to finish** (or long-press the Sarecurity app icon on the phone and choose **Connect Android Auto**, then type the 8-character code). The app exchanges the one-time code for a device token stored in its private preferences. The token is stored hashed on the server and can be removed at any time from the same Settings section. The car app can only call the read-only `/api/auto/*` endpoints.
- **Android Auto settings:** sideloaded apps are not on the Play Store, so enable **Unknown sources** in Android Auto: open Android Auto on the phone, tap **Settings → About** (or the version number) ten times to unlock developer mode, then use the three-dot menu → **Developer settings → Unknown sources**. The Sarecurity icon then appears in the Android Auto media app list. Android Auto requires Android 9 or later on the phone.
- **Notifications in Android Auto (version 1.5.0):** while the phone is connected to Android Auto, Web Push alerts are rebuilt as Android Auto-compatible notifications and appear in the car (heads-up and in the car's notification centre) and can be read aloud. The car card offers **Reply** and **Mark read** actions (Android Auto only surfaces MessagingStyle notifications that carry both). **Mark read** triggers the same action as the phone notification, marking the alert read and clearing it; a spoken **Reply** is not sent anywhere, but it acknowledges the alert (dismisses the card and marks it read when the web app supplied that action). Tapping the card opens the article in Sarecurity as usual. Outside Android Auto the notification keeps its normal Sarecurity look.
  - This requires the notification to be posted by the Sarecurity app rather than the browser (Settings → Reading → Push notifications with the app installed) and Android Auto's connection provider (`androidx.car.app.connection`) to report the car as connected. The app declares both the `media` and `notification` car app capabilities in `res/xml/automotive_app_desc.xml`.
  - If alerts show on the phone after disconnecting but never appear in the car, check Android Auto's own notification settings and that Sarecurity notifications are allowed in Android **Settings → Apps → Sarecurity → Notifications**.
- **Troubleshooting:** if the car shows an empty library, check the phone has a text-to-speech engine installed (Android Settings → Accessibility → Text-to-speech output) and that the device is still listed under Settings → General → Android Auto. If audio stops, reconnect the phone or remove and re-pair the device.

The app uses the web app's self-hosted default fonts (Lexend, Arvo and Google Sans Code), which load immediately in the WebView too.

**On-device Gemini Nano (1.8.0, optional since 1.8.3 web update):** `NanoBridge.java` exposes `window.SarecurityNano` to the web app (`checkStatus`, `download`, `generate`) using `com.google.mlkit:genai-prompt:1.0.0`. `public/nano.js` detects the bridge and routes Gemini Nano actions through it. In Settings -> AI, Gemini Nano is now an optional checkbox alongside a normal server-side AI provider; if Nano is unavailable on the device, interactive AI actions fall back to the server-side provider, and background tasks always use the server-side provider. While Nano runs a prompt the loading message says "This could take a while...". Settings -> AI shows native availability, a download button and MB progress. Requires Android 8+, a supported device with AICore and a locked bootloader. Web Push notification delegation (TWA/Chrome) is not available in the WebView host; Android Auto media playback and the native app-icon picker still work.

**Native passkeys (1.8.1):** Android WebView does not implement WebAuthn, so `PasskeyBridge.java` exposes `window.SarecurityPasskey` backed by Android Credential Manager (`androidx.credentials:credentials:1.6.0` + `credentials-play-services-auth:1.6.0`). `public/webauthn.js` uses the bridge when present for `create`/`get`; `login.html` and `account.html` passkeys work on Android 9+ (API 28+). The server accepts the Android app origin (`android:apk-key-hash:eeYiNJPQrSabMZIyyZulv5KMuFKKOUyT9icBWGWBC4U`) for passkey verification and `/.well-known/assetlinks.json` includes `delegate_permission/common.get_login_creds` alongside `handle_all_urls`.

**Edge-to-edge / status bar (1.8.2):** The WebView is padded by system bar/display-cutout/keyboard insets so content no longer stretches under the status/notification bar. The root background and status/navigation bars use the active theme's panel colour via the `SarecurityTheme` JS bridge (`applyThemeColor()` updates it on theme changes), with light/dark status-bar icon appearance chosen from the colour's luminance.

**Launcher icon centring (1.8.3):** The adaptive-icon foreground glyph is now centred on its actual bounding box in the 108x108 viewport (previously the fixed translate left all launcher icons slightly to the left). `android/generate-icon-pack.js` regenerated every mipmap foreground/legacy PNG and the classic vector foreground; the icon picker wording no longer repeats the app name.

**England cross centring (1.8.9):** Moved the England St George's cross down to `y=12.9` (vertical) / `y=15.5` (horizontal) so the gaps above and below it (1.4 units each) are equal between the header (`y=8.5..11.5`) and footer (`y=22.3..24`) bars; cross remains 8×8. Also updated the England notification silhouette, favicon/web icons, and top-left brand SVG; `APP_ICON_VERSION=20261223j`, `FAVICON_VERSION=20261223s`, `early.js?v=20261223s`, `app.js?v=20261223br`, `SW_VERSION=20261223br`. Android 1.8.9 / versionCode 27. **1.8.10** rebuilds the APK with the centred England launcher/notification icon (and latest web assets loaded from the live site); versionCode 28.\n\n**Themed icons (1.8.11, refined in 1.8.12):** every one of the 25 adaptive launcher icons has a `mipmap-anydpi-v33` variant with a `<monochrome>` layer (`@drawable/ic_launcher_monochrome_book`, `..._catalonian`, `..._england`) so Android 13+ themed icons tint the book, newspaper/Sagrada and newspaper/St George cross silhouettes. 1.8.12 trims the folded back page so its outline no longer draws a stray line across the front sheet in the Catalonian and England icons, and restores the word lines (header/side/footer bars) on the England icon. Generated monochrome density PNGs live in `res/drawable-*`; generator `android/generate-icon-pack.js` is the source of truth. Version 1.8.12 / versionCode 30.

**Smoother slide transitions (1.8.8):** `SarecurityLauncherActivity` now explicitly sets `webView.setLayerType(View.LAYER_TYPE_HARDWARE, null)`, `setRendererPriorityPolicy(RENDERER_PRIORITY_IMPORTANT, false)`, background colour and no overscroll; manifest sets `android:hardwareAccelerated="true"`. The web CSS uses `translate3d` keyframes plus persistent `transform: translate3d(0,0,0)`, `will-change: transform` and `backface-visibility: hidden` on the palette/profile/settings cards and Settings panes to prevent layer drop and end-of-animation flash. Android 1.8.8 / versionCode 26.

**Back button (1.8.7):** `SarecurityLauncherActivity.onBackPressed()` first calls `window.__sfHandleBack()` in the WebView, which closes the command palette, any open modal/profile sheet, the hamburger sidebar, context menus or view/user menus and returns `true`. If nothing is open it falls back to `webView.goBack()` and then exits. The palette also pushes a same-URL history state (`{ sfPalette }`) and closes on `popstate`, so back within the palette no longer exits the app even on 1.8.6 web updates. Android 1.8.7 is versionCode 25.

**First-login Android introduction (1.8.6):** The web app detects the Android WebView host and on first launch shows a 5-step **Android extras** modal (stored per device in `localStorage` `sf-android-intro-v1`): overview, notifications (shows native permission status and opens Android's app notification settings via the new `SarecurityApp` bridge in `AppBridge.java`), Android Auto setup (closes the intro and opens Settings -> General scrolled to Connect Android Auto), app icon (Choose app icon opens `sarecurity://icon`, or Keep current icon), and optional Gemini Nano (checkbox to enable `ai.preferNano`, Download Gemini Nano when offered, Open AI settings). Finishing saves the Nano preference and continues to the normal tutorial if `tutorialPending`. The intro can be reopened from the profile menu's **Android extras** item. Android 1.8.6 adds `SarecurityApp` (`isAndroidApp`, `notificationsEnabled`, `openNotificationSettings`) and versionCode 24. Note: Web Push itself still requires a browser/TWA; the intro's notification step covers app notification permission/settings.

**Launcher label (1.8.5):** Every launcher `activity-alias` now uses `android:label="@string/app_name"` ("Sarecurity") instead of its `icon_name_<id>` label, so changing between Classic, Light, Dark, etc. no longer renames the home-screen app to the icon design name. The icon picker still uses `icon_name_<id>` for its option captions. To customise the app title shown inside the web/Android app, use **Settings -> General -> App name** in the web app (the Android launcher label remains "Sarecurity").

**Catalonian/England icon cleanup (1.8.4):** Removed the triangular diagonal tick path at the bottom-right of the Catalonian and England newspaper glyphs (including their monochrome notification silhouettes) and adjusted the England newspaper text bars to the same proportions as the book icons (14x3 header, 5.5x1.7 lines, 14x1.7 footer), with the St George's cross centred in the body. Favicons and installable web app icons regenerated; `APP_ICON_VERSION` bumped to `20261223i` and `FAVICON_VERSION` to `20261223r`.

Chrome verifies the app against `https://feed.sarecurity.uk/.well-known/assetlinks.json` using the signing certificate below. If verification fails, check that the server is serving that URL publicly with status 200 (it is intentionally reachable without signing in), and that `ANDROID_PACKAGE` and `ANDROID_CERT_SHA256` in `server.js` match this app.

## Share to Sarecurity

Version 1.4.0 makes the app a share target as well as the installed web app:

- Sarecurity appears in the Android share sheet for shared links and text (`ACTION_SEND`, `text/plain`).
- Sharing opens the TWA straight to `/share`, which shows the same **Share to Sarecurity** sheet as the web app: **Save page**, **Add feed**, **Analyze with AI**, **Open link** or **Cancel**. The page title is taken from the share subject and the link from the shared text.
- The app passes the target URL to the browser through the Android Browser Helper share-target metadata (`android.support.customtabs.trusted.METADATA_SHARE_TARGET`, JSON in `res/values/strings.xml` as `share_target`). `SarecurityLauncherActivity.onNewIntent` re-launches the TWA when a share arrives while the app is already running.
- This requires the TWA browser path (Chrome or another TWA-capable browser). On the Custom Tabs fallback the share extras are not used.
- The APK still needs no server changes: `/share` and the web manifest `share_target` are already served by the web app.

## Notifications

Version 1.1.0 adds notification delegation (`NotificationDelegationService`) and the `POST_NOTIFICATIONS` permission:

- Web Push alerts received for the app are posted by **Sarecurity**, with the app's name and monochrome status-bar icon, in a **Security alerts** notification channel, instead of being posted by the browser.
- Version 1.2.0 fixes the status-bar icon. Android renders small notification icons from the alpha channel only, so a normal full-colour app or badge icon becomes a solid white square. The app ships monochrome silhouettes generated by `android/generate-icon-pack.js`: `ic_notification_icon.png` (book, from `android/notification-icon.svg`), `ic_notification_icon_catalonian.png` (newspaper + Sagrada Família) and `ic_notification_icon_england.png` (newspaper + St George's cross). `AppIcons.notificationIconRes()` picks the silhouette for the chosen launcher icon family, and `AppIcons.notificationLargeIcon()` supplies the matching colored large icon for both delegated phone notifications and Android Auto notifications. Web Push payloads use the active theme's `/icons/icon-<theme>-192.png` and matching `/icons/badge-96.png` / `badge-catalonian-96.png` / `badge-england-96.png` for browser-posted notifications.
- Tapping a notification opens the Sarecurity app (not a separate browser tab).
- `SarecurityLauncherActivity` asks for Android's notification permission once on first launch on Android 13+; the browser's own Web Push permission prompt is delegated to the app as well.
- The notification titles no longer include a "Sarecurity alert:" prefix. A single new alert uses the article title; a batch uses "N new alerts". Android always labels notifications with the app name "Sarecurity".

To use push in the app: open **Settings → Reading → Push notifications**, tick **Send push notifications to this device**, allow notifications, then use **Send test notification**. If notifications were previously blocked for Sarecurity, enable them in Android **Settings → Apps → Sarecurity → Notifications**.

## Signing

Signing material lives in `android/keystore/`:

- `sarecurity-release.jks` - release keystore (PKCS12, RSA 4096, alias `sarecurity`)
- `keystore-password.txt` - generated store/key password
- `cert-sha256.txt` - certificate SHA-256 fingerprint

Certificate SHA-256 fingerprint (must match `/.well-known/assetlinks.json`):

```
79:E6:22:34:93:D0:AD:26:9B:31:92:32:C9:9B:A5:BF:92:8C:B8:52:8A:39:4C:93:F6:27:01:58:65:81:0B:85
```

Back up `android/keystore/` somewhere safe and private. Android only accepts an update if it is signed with the same key, so losing this keystore means future builds cannot be installed over the existing app without uninstalling it first. The keystore and password are excluded from git by `.gitignore`.

## Rebuild

The toolchain used for the build is portable and installed under `%LOCALAPPDATA%\Android` (JDK 21, Gradle 8.9, Android SDK platform 35 and build-tools 35.0.0). From the project root in PowerShell:

```powershell
$base = "$env:LOCALAPPDATA\Android"
$env:JAVA_HOME = "$base\jdk-21"
$env:ANDROID_HOME = "$base\Sdk"
& "$base\gradle-8.9\bin\gradle.bat" -p android\twa assembleRelease --console=plain
Copy-Item android\twa\app\build\outputs\apk\release\app-release.apk android\Sarecurity-1.8.12.apk
```

The build reads the password from `android/keystore/keystore-password.txt`, or from `SARECURITY_KEYSTORE_PASSWORD`, `SARECURITY_KEY_ALIAS` and `SARECURITY_KEY_PASSWORD` if set.

When releasing an update:

1. Increase `versionCode` and `versionName` in `android/twa/app/build.gradle`.
2. Rebuild and copy the new APK to `android/`.
3. Install it over the old app - Android keeps the app data and the signing key stays the same.

Changing the package name or signing key requires updating `ANDROID_PACKAGE` / `ANDROID_CERT_SHA256` in `server.js`, redeploying the server, and uninstalling the old app before installing the new one.

## Project layout

- `android/twa/` - minimal Gradle project using `com.google.mlkit:genai-prompt:1.0.0` (on-device Gemini Nano via ML Kit GenAI / AICore), `com.google.androidbrowserhelper:androidbrowserhelper:2.5.0` and Media3 (`androidx.media3:media3-session` / `media3-exoplayer` 1.7.1), plus `NotificationDelegationService`, `SarecurityLauncherActivity` (WebView host), `NanoBridge` (Gemini Nano JS bridge), `AutoMediaService` (Android Auto media library + text-to-speech playback), `AutoPairActivity` (pairing code entry / deep link handler), `IconPickerActivity` (app icon picker) and `AppIcons` (icon pack + alias switching) in `app/src/main/java/uk/sarecurity/feed/`
- `android/generate-icon-pack.js` - generates the app icon pack (PNG/adaptive icons, `AppIcons.java`, icon strings/colours and the manifest `activity-alias` entries)
- `android/twa/app/src/main/res/xml/automotive_app_desc.xml` - declares the app as an Android Auto media app; `res/xml/shortcuts.xml` adds the long-press **Connect Android Auto** launcher shortcut
- `android/twa/app/src/main/res/values/strings.xml` - `share_target` JSON passed to the browser so shares open `/share` in the TWA
- `CarConnection.java` / `CarAlertActionReceiver.java` - detect an active Android Auto connection and handle the car notification's Reply / Mark read actions
- `android/keystore/` - signing material (keep private)
- `android/icon.svg`, `android/icon-render.html` - icon source artwork used to render the web and launcher PNGs
- `android/notification-icon.svg` - monochrome status-bar badge source used for `public/icons/badge-96.png` and the Android `ic_notification_icon` drawable
- `public/icons/` - web manifest icons and the monochrome notification badge served by the app
- `server.js` - serves `/manifest.webmanifest`, `/icons/*` and `/.well-known/assetlinks.json` publicly (before the sign-in gate)

The TWA points at `https://feed.sarecurity.uk/`. If the public URL changes, update `launch_url` in `android/twa/app/src/main/res/values/strings.xml` and the `host` in `android/twa/app/src/main/AndroidManifest.xml`, then rebuild. The server route `/manifest.webmanifest` and the `/.well-known/assetlinks.json` route also need to match the new host.
