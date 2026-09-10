# IssieAlbum

A React Native photo album app that lets users build interactive albums — pages
with drawings, text, images, emojis and audio recordings on a Skia-based canvas.

- **Package / bundle id**: `org.issieshapiro.issiealbum`
- **Platforms**: Android + iOS
- **Architecture notes**: see [`CLAUDE.md`](CLAUDE.md) and [`ARCHITECTURE.md`](ARCHITECTURE.md)

---

# Development

## Prerequisites

| Tool | Version / location |
| --- | --- |
| Node | >= 22.11.0 (see `engines` in `package.json`) |
| JDK | OpenJDK 21 — `/opt/homebrew/opt/openjdk@21` |
| Android SDK | `~/Library/Android/sdk` |
| Xcode | with CocoaPods via `bundle install` |

Android builds need this environment. `JAVA_TOOL_OPTIONS` is **required**:
without it AGP 8.12+ treats a JNA "restricted method" warning from the prefab
binary as fatal and the build dies at `:react-native-nitro-modules:configureCMakeDebug`.

```sh
export JAVA_HOME=/opt/homebrew/opt/openjdk@21
export PATH="$JAVA_HOME/bin:$PATH"
export JAVA_TOOL_OPTIONS="--enable-native-access=ALL-UNNAMED"
```

## Install dependencies

```sh
npm install            # runs patch-package via postinstall
bundle install         # CocoaPods itself (first clone only)
cd ios && bundle exec pod install && cd ..
```

Re-run `pod install` every time native iOS dependencies change.

## Run

Start Metro in one terminal:

```sh
npm start
```

Then build and install in another:

```sh
npm run android        # or: cd android && ./gradlew installDebug
npm run ios
```

Both platforms can also be built directly from Android Studio / Xcode.

Fast Refresh applies JS changes on save. For a full reload:

- **Android**: <kbd>R</kbd> twice, or "Reload" in the Dev Menu (<kbd>Cmd ⌘</kbd> + <kbd>M</kbd>)
- **iOS**: <kbd>R</kbd> in the Simulator

## Emulators & devices

```sh
~/Library/Android/sdk/emulator/emulator -list-avds
~/Library/Android/sdk/emulator/emulator @Pixel_3a &
~/Library/Android/sdk/platform-tools/adb devices
```

## Tests & lint

```sh
npm test               # jest
npm run lint           # eslint
npm run e2e:build      # detox, ios.sim.debug
npm run e2e:test
```

## Logs

```sh
adb logcat -s ReactNativeJS                          # JS logs only
adb logcat | grep org.issieshapiro.issiealbum        # everything from the app
adb logcat | grep -E "Firebase|AppCheck|RNFBApp"     # Firebase / App Check
```

## Cleaning

Ordinary clean (build outputs only):

```sh
cd android && ./gradlew --stop && ./gradlew clean && rm -rf app/.cxx
```

Full reset (also wipes `node_modules` and Pods):

```sh
rm -rf node_modules ios/Pods ios/build android/app/build android/build android/.gradle
npm install
cd ios && bundle exec pod install && cd ..
```

> Do **not** wipe `~/.gradle/caches` as part of a routine clean. Gradle re-registers
> transform hashes without re-extracting files, which breaks the next build. Only
> reset that cache via the shared `clean-builds.sh` full reset.

After a full clean, `ios/Podfile.lock` is a **tracked** file — restore it with
`git checkout -- ios/Podfile.lock` so the tree stays clean (release tooling
refuses to run on a dirty repo, see below).

## Common build issues

| Symptom | Fix |
| --- | --- |
| "Unable to locate a Java Runtime" | Export `JAVA_HOME` / `PATH` as above |
| Fails at `configureCMakeDebug` | Missing `JAVA_TOOL_OPTIONS` |
| ADB "Operation not permitted" | `killall adb && adb start-server` |
| `NoSuchFileException` on `settings-plugin.jar` | Stale daemon — `./gradlew --stop`, then rebuild |
| Emulator won't start from CLI | Launch it manually first, then `npm run android` |
| `Could not find method jcenter()` | A library still uses the removed jCenter repo. Patch it out with `patch-package` — see `patches/react-native-tts+4.1.1.patch` |

### Patched dependencies

Native fixes live in `patches/` and are applied by `patch-package` on `postinstall`:

- `react-native-tts` — Objective-C `BOOL *` → `BOOL` parameter fixes, and removal of
  a legacy `jcenter()` buildscript block that breaks under Gradle 9
- `rn-emoji-keyboard` — emoji keyboard rendering fixes

To change one, edit the file under `node_modules/`, then regenerate:

```sh
npx patch-package <package-name>
```

---

# Deploying to the stores

## Android → Google Play

Deployment is automated through the shared tooling in the sibling repo
`../issie-shared/android` (Fastlane + shared keystore + service-account creds).

### Preconditions

1. **Clean git tree** — Fastlane aborts if `git status --porcelain` is non-empty.
   Commit or stash everything first, including a deleted `ios/Podfile.lock`.
2. `../issie-shared/android/fastlane/release-admin-creds.json` exists (Play service account).
3. `../issie-shared/android/keys/uploadkeystore.jks` exists (upload keystore, alias `key0`).
4. `android/gradle.properties` and `android/version.properties` are present.

### Deploy

```sh
npm run deploy:android
```

This runs `../issie-shared/android/deploy.sh issiealbum org.issieshapiro.issiealbum`, which:

1. Sets up JDK 21 and the required `JAVA_TOOL_OPTIONS`
2. Runs `npm install`
3. Stops Gradle daemons, removes `app/.cxx`, runs `./gradlew clean`
4. Increments `issiealbum.versionCode` in `android/version.properties`
5. Builds a signed release bundle → `android/app/build/outputs/bundle/release/app-release.aab`
6. Uploads to the Play **internal** track as a **draft** (no metadata, images or screenshots)
7. Commits the version bump (`Bump issiealbum version for release`)

The build is unflavored, so the AAB lands in `bundle/release/`, not a flavor subdirectory.

### Versioning

`android/version.properties` is the source of truth:

```properties
issiealbum.versionCode=5
issiealbum.versionName=1.0
```

`versionCode` auto-increments on every deploy. Bump `versionName` by hand when
you want a new user-visible version.

### After the upload

The release is left as a **draft** — nothing is live until you act in the console:

1. Open [Google Play Console](https://play.google.com/console) → **Testing** → **Internal testing**
2. Open the draft release, add release notes
3. **Review release** → **Start rollout to Internal testing**
4. Promote to Closed / Open testing / Production when ready

### Manual release build

To produce a bundle or APK without uploading:

```sh
cd android
./gradlew bundleRelease     # → app/build/outputs/bundle/release/app-release.aab
./gradlew assembleRelease   # → app/build/outputs/apk/release/
```

### Android troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| "Git repository is dirty!" | Commit/stash; check for a deleted `ios/Podfile.lock` |
| "Upload key mismatch" | Wrong keystore — must be `issie-shared/android/keys/uploadkeystore.jks` |
| "Version code already exists" | Bump `issiealbum.versionCode` in `android/version.properties` |
| "Store listing incomplete" | Fill required store-listing fields before publishing |
| `release-admin-creds.json` not found | Copy the Play service-account key into `issie-shared/android/fastlane/` |

First-time setup for a brand-new listing is documented in
[`FIRST_RELEASE_GUIDE.md`](FIRST_RELEASE_GUIDE.md).

## iOS → App Store Connect

There is no Fastlane lane for iOS; releases go through Xcode.

1. Make sure Pods are current:
   ```sh
   cd ios && bundle exec pod install && cd ..
   ```
2. Bump the version in `ios/IssieAlbum.xcodeproj/project.pbxproj`
   (`MARKETING_VERSION` for the user-visible version, `CURRENT_PROJECT_VERSION`
   for the build number) — or via Xcode's target settings.
3. Open `ios/IssieAlbum.xcworkspace` in Xcode.
4. Select **Any iOS Device (arm64)**, then **Product → Archive**.
5. In the Organizer, **Distribute App → App Store Connect → Upload**.
6. In App Store Connect, attach the build to a TestFlight group or a new version.

### Store media

Screenshots and app previews can be pushed with the helper script (it uses the
App Store Connect API and can also clear a stuck media state):

```sh
python3 asc_upload.py --clear           # clear all media
python3 asc_upload.py --upload          # upload screenshots + previews
python3 asc_upload.py --clear --upload
```

Fill in `KEY_ID`, `ISSUER_ID`, `KEY_PATH` and `APP_ID` at the top of the script
before running. Asset size requirements are listed in
[`app-store-media-req.md`](app-store-media-req.md).

---

# Further reading

- [`CLAUDE.md`](CLAUDE.md) — architecture patterns, canvas coordinate system, rotation handling
- [`ARCHITECTURE.md`](ARCHITECTURE.md) — overall structure
- [`ANDROID_BUILD_SETUP.md`](ANDROID_BUILD_SETUP.md) — detailed Android build & debug notes
- [`FIRST_RELEASE_GUIDE.md`](FIRST_RELEASE_GUIDE.md) — first-time Play Console setup
- [`PRIVACY_POLICY.md`](PRIVACY_POLICY.md)
- [React Native docs](https://reactnative.dev/docs/getting-started)
