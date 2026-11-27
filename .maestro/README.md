# Maestro flows (smoke e2e)

The full e2e suite is Detox (`e2e/`, `npm run e2e:test`). These Maestro flows are
a lighter smoke check that runs on any installed build:

    maestro test .maestro/                                         # iOS, org.issieshapiro.issieAlbums
    maestro test -e APP_ID=org.issieshapiro.issiealbum .maestro/   # Android

They use the app's existing testIDs (new-album-*, album-card-*, tool-*, editor-*).

Android: `maestro --device <emulator> test -e APP_ID=<android id> <flow>` (the id is in each flow's first line;
needs `JAVA_HOME=/opt/homebrew/opt/openjdk@21`). The flows read `appId: ${APP_ID || "<ios id>"}`: an `env:` default
would override `-e`. Debug builds load JS from Metro: on iOS point the app at it with
`xcrun simctl spawn <udid> defaults write <bundle id> RCT_jsLocation localhost:<port>`; on Android `adb reverse tcp:<port> tcp:<port>`.
