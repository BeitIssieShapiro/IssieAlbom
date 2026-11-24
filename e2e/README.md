# End-to-end tests (Detox)

`album-features.test.ts` creates an album and goes through it:
- **Editor:** the pen (with undo and redo), a second pen color, an emoji, the page background, a
  title, an audio recording, adding a page, moving between pages, and deleting a page.
- **View mode:** adding an emoji (this used to crash the app), and undoing, redoing and deleting it.
- **Saving:** leaving the album and opening it again keeps everything.

It deletes the album at the end.

The canvas is drawn by Skia, so the tests read what a page holds from hidden views (dev builds only):
`editor-state` in the editor (`strokes:2 pts:41,41 texts:1 emojis:1 audio:1 bg:#E6F3FF page:1/2 ...`)
and `page-state-<n>` in view mode (`viewEmojis:1 selected:1`).

## Run

Start Metro first (`npm start`): the tests use debug builds.

| Device | Build once (and after native changes) | Run |
| --- | --- | --- |
| iPad simulator | `npm run e2e:build` | `npm run e2e:test` |
| Android tablet emulator | `npm run e2e:android:build` | `DETOX_AVD=<a tablet AVD> npm run e2e:android` |
| Android device (USB) | same build | `npm run e2e:android:device` |

Add `-t "view mode"` to run some of the tests. Options:
- `E2E_SCREENSHOT_DIR=/some/dir` - copy the tests' screenshots there
- `E2E_KEEP=1` - keep the album and screen after the run, to look at a failure
- device names: `DETOX_IPAD`, `DETOX_IPHONE`, `DETOX_AVD`, `DETOX_ADB_NAME`

## Notes

- **Tablets only for now.** On phones the editor runs in landscape and its tool strip and tool panel
  scroll; Detox cannot scroll them reliably yet (`ios.iphone.debug` is configured but most tests fail).
- On iOS the app is launched with `e2e=1`, which hides the dev warnings banner (it covers buttons).
- On Android only the app module's test APK is built: `react-native-splash-screen` breaks the test
  build of the other modules (old support library).
- The emoji keyboard's cells get test IDs (`emoji-<name>`, e.g. `emoji-grinning face`) through
  `patches/rn-emoji-keyboard+1.7.0.patch`.
- Not covered: images (photo picker, camera, search), tiles, word mapping, export and sharing.
