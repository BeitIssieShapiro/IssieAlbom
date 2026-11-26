# Maestro flows (smoke e2e)

The full e2e suite is Detox (`e2e/`, `npm run e2e:test`). These Maestro flows are
a lighter smoke check that runs on any installed build:

    maestro test .maestro/                                         # iOS, org.issieshapiro.issieAlbums
    maestro test -e APP_ID=org.issieshapiro.issiealbum .maestro/   # Android

They use the app's existing testIDs (new-album-*, album-card-*, tool-*, editor-*).
