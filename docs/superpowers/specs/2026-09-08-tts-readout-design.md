# Text-to-Speech Readout Design

## Overview

Pages can carry a recorded audio narration (`page_audio`). When no recording
exists, the app should instead read the page's text aloud with the system
text-to-speech engine. A speaker button in view mode replays whichever source
is available — recording if present, TTS otherwise — and a global switch
controls whether playback also starts automatically when a page opens.

Title text and tiles are mutually exclusive: `handleTilesConfirm` in
`PageEditorScreen` deletes `page_title_text` when tiles are created. A page
therefore has a title, or tiles, or neither. Pages with neither have nothing to
speak, and the speaker button is hidden.

Voice, speech rate, and pitch are chosen once in the global Settings screen.
The spoken language is detected per page from the text itself, so a Hebrew page
is read by a Hebrew voice even when the chosen default voice is English.

## Dependency

Add `react-native-tts` and run `pod install`. No Android manifest change and no
iOS capability are required for speech synthesis.

## Data Model

### Preferences

Extend `Preferences` in `src/services/PreferencesService.ts`:

```typescript
export interface VoicePreferences {
  voiceId: string | null;   // OS voice identifier, null = system default
  language: string | null;  // BCP-47 tag of the chosen voice, e.g. "he-IL"
  rate: number;             // 0.3 slow / 0.5 normal / 0.7 fast
  pitch: number;            // 0.8 low / 1.0 normal / 1.2 high
}

export interface Preferences {
  theme: ThemeName;
  language?: LanguageCode;
  voice?: VoicePreferences;
  autoSpeakOnPageOpen?: boolean;
}
```

Defaults, applied when the field is absent so existing preference files keep
working:

```typescript
voice: { voiceId: null, language: null, rate: 0.5, pitch: 1.0 }
autoSpeakOnPageOpen: true
```

`autoSpeakOnPageOpen` defaults to `true` to preserve today's behaviour, where
recorded audio auto-plays 1.5s after a page becomes active.

Add `setVoicePreferences(v: VoicePreferences)`, `getVoicePreferences()`,
`setAutoSpeakOnPageOpen(b: boolean)` and `getAutoSpeakOnPageOpen()` following
the existing `setTheme`/`getTheme` load-mutate-save pattern.

No changes to `AlbumPageV2` or any element type. Speech is derived from
existing page content and stored nowhere.

## New Service: `src/services/TextToSpeechService.ts`

A thin wrapper over `react-native-tts`, ported from
`IssieBoardNG/apps/issievoice/src/services/TextToSpeech.ts` with two additions.

```typescript
export interface Voice {
  id: string;
  name: string;
  language: string;
}

export interface SpeechHandle {
  cancel: () => void;
}
```

### Ported members

`initialize()`, `speak(text)`, `stop()`, `setRate(rate)`, `setPitch(pitch)`,
`setLanguage(language)`, `setVoice(voiceId)`, `getAvailableVoices()`.

`setRate` calls `NativeModules.TextToSpeech.setDefaultRate(rate)` directly
rather than `Tts.setDefaultRate`. The `react-native-tts` JS wrapper passes an
extra boolean argument that causes a `BOOL*` vs `float` bridge type error on
iOS. This is a known issue that IssieCalc already works around; keep the
workaround and the comment explaining it.

### `speakSequence`

```typescript
speakSequence(
  items: string[],
  onIndexChange: (index: number) => void,
  onDone: () => void
): SpeechHandle
```

Speaks `items` one at a time. Before each item it calls `onIndexChange(i)`;
the next item starts on the `tts-finish` event. After the last item it calls
`onIndexChange(-1)` then `onDone()`.

`cancel()` stops playback, detaches the listener, calls `onIndexChange(-1)` and
does **not** call `onDone`. A new `speakSequence` call cancels any sequence
still in flight — only one sequence runs at a time.

The `tts-finish` listener is attached per sequence and removed in `cancel()`
and after the final item, so listeners never accumulate.

### `pickVoiceForLanguage`

```typescript
pickVoiceForLanguage(lang: string, preferred: VoicePreferences): Promise<void>
```

`lang` is a 2-letter code from `detectLanguageFromText`. Resolution order:

1. If `preferred.voiceId` is set and `preferred.language` starts with `lang`,
   apply that voice and language.
2. Otherwise, find the first voice from `getAvailableVoices()` whose
   `language` starts with `lang`; apply it.
3. Otherwise, call `setLanguage(lang)` only and let the OS pick a voice.

`rate` and `pitch` from `preferred` are applied in every case. The voice list
is fetched once and cached in the service.

## New Context: `src/contexts/VoiceContext.tsx`

Mounted in `src/App.tsx` alongside `ThemeProvider` and `LanguageProvider`.

```typescript
interface VoiceContextValue {
  voiceId: string | null;
  language: string | null;
  rate: number;
  pitch: number;
  autoSpeak: boolean;
  voices: Voice[];
  voicesLoading: boolean;
  setVoice: (voiceId: string, language: string) => void;
  setRate: (rate: number) => void;
  setPitch: (pitch: number) => void;
  setAutoSpeak: (on: boolean) => void;
  speak: (text: string) => void;
  speakSequence: (items: string[], onIndexChange: (i: number) => void, onDone: () => void) => SpeechHandle;
  stop: () => void;
}
```

On mount the provider loads preferences, calls `TTS.initialize()`, applies
language/voice/rate/pitch, and fetches the voice list.

Every setter writes state, updates a matching ref, and persists to
`PreferencesService`. Per the project's closure rules in `CLAUDE.md`, all
values consumed inside `speak` / `speakSequence` are read from refs, never
from captured state, because those functions are invoked from timers and from
callbacks passed to child components.

`speak(text)` runs `detectLanguageFromText(text)` from
`src/utils/languageDetection.ts`, awaits `pickVoiceForLanguage`, then speaks.
`speakSequence` does the same using the joined text of all items to detect the
language once for the whole sequence.

## New Component: `src/components/VoiceSettingsPanel.tsx`

Rendered as a section inside the existing `SettingsScreen` modal, below the
theme selector. Structurally ported from
`IssieBoardNG/apps/issiecalc/src/components/CalcVoiceSettingsPanel.tsx`,
restyled to this app's `useTheme()` colours, spacing, and border radii instead
of IssieCalc's hardcoded palette. It does **not** import IssieCalc's
`ButtonGroupRow`; a local button-row helper is defined in the panel file.

Contents:

- **Speech speed** — slow / normal / fast, mapping to rate 0.3 / 0.5 / 0.7.
- **Voice pitch** — low / normal / high, mapping to pitch 0.8 / 1.0 / 1.2.
- **Voice** — a collapsed dropdown showing the current voice name and its
  language. Expanding reveals a language search box and the voice list grouped
  by language prefix, each row with a "Test" button that applies the voice and
  speaks a short sample. Selecting a row sets the voice and collapses the list.

The panel respects `isRTL` from `useLanguage()` for row direction and text
alignment, matching how `SettingsScreen` already handles RTL.

Calc's readout-mode, terminology, and decimal-digits controls are **not**
ported — they are calculator-specific.

### i18n

New keys under a `voice.` namespace in `src/i18n/translations.ts`, with `en`,
`he`, and `ar` values: `voice.title`, `voice.speechSpeed`, `voice.pitch`,
`voice.slow`, `voice.normal`, `voice.fast`, `voice.low`, `voice.high`,
`voice.test`, `voice.searchLanguage`, `voice.noLanguageMatches`,
`voice.none`, `voice.autoSpeak`.

## PageCard Changes

`PageCard` owns the speech logic because it already derives `pageAudio`,
`tiles`, and the title text from its compiled queue.

### Derived speakable content

```typescript
const titleText = texts.find(t => t.id === PAGE_TITLE_ID);
const speakItems: string[] | null =
  tiles && tiles.words.length > 0 ? tiles.words.map(w => w.text)
  : titleText?.text?.trim() ? [titleText.text] : null;

const hasAudio = !!pageAudio?.audioPath;
const canSpeak = hasAudio || speakItems !== null;
```

For tiles, `speakItems` follows `tiles.words` order — the source order, not
`TilesElement`'s reversed render order — so RTL pages are read in the correct
sequence.

### New prop and ref members

```typescript
onSpeakableChange?: (canSpeak: boolean) => void; // new prop
```

Fired from a `useEffect` on `canSpeak` so `AlbumScreen` knows whether to render
the speaker button. The carousel keeps three cards mounted, so every mounted
card would fire this and the last to render would win. The effect therefore
fires only when `autoPlayAudio` is true — that prop is already
`currentPageIndex === actualPageIndex`, i.e. "this card is the active one" —
and the effect depends on both `canSpeak` and `autoPlayAudio` so the value is
re-reported when a card becomes active.

Added to `PageCardRef`:

```typescript
canSpeak: () => boolean;
playOrSpeak: () => void;
stopSpeaking: () => void;
```

### `playOrSpeak`

The single entry point used by the button, by auto-play, by the title tap, and
by the first-tile long press.

- If `hasAudio`: bump `triggerAudioPlay` exactly as today.
- Else if `speakItems`: call `voice.speakSequence(speakItems, onIndex, onDone)`
  where `onIndex` maps the sequence index to a highlight index and `onDone`
  clears it.
- Else: no-op.

### Tile highlighting during TTS

`TilesElement` highlights a tile when
`word.originalIndices.includes(highlightedWordIndex)`. The sequence callback
therefore sets `currentWordIndex` to `tiles.words[i].originalIndices[0]`, and
to `-1` when the sequence ends or is cancelled. No change to the highlight
mechanism itself.

The existing `highlightedWordIndex` prop — used by video export to drive the
highlight externally — keeps priority over `currentWordIndex`, as it does now.

### Tile press without audio

`handleTilePress(originalIndices)` currently returns early when there is no
audio. It becomes:

- With audio: seek and stop-at as today, unchanged.
- Without audio: find the tile whose `originalIndices` match, speak its text as
  a one-item sequence, and highlight it for the duration.

`onTilePressViewMode` and `onTileLongPressViewMode` are wired whenever
`canSpeak`, not only when `pageAudio?.audioPath` exists. `TilesElement` needs
no change for this — it already renders a pressable tile whenever the handler
prop is supplied.

### Title tap

`onCanvasClick` currently triggers replay only when audio exists and the tapped
element is the title. The audio condition is dropped; the handler calls
`playOrSpeak()` whenever the tapped element is `page_title_text`.

### Auto-play on page open

The existing effect that fires 1.5s after a card becomes active is generalised:

```typescript
useEffect(() => {
  if (!autoPlayAudio) return;      // not the active card
  if (!autoSpeakRef.current) return; // global switch is off
  if (!canSpeak) return;
  const handle = setTimeout(() => playOrSpeakRef.current(), 1500);
  return () => clearTimeout(handle);
}, [autoPlayAudio, canSpeak]);
```

`playOrSpeak` is invoked through a ref rather than captured directly, because
the timer callback would otherwise close over a stale version of it — the
closure rule from `CLAUDE.md` applied to a `setTimeout` callback.

This is a deliberate behaviour change: with the switch off, recorded audio no
longer auto-plays either. One switch governs "speak on page open" regardless of
source.

### Stopping

Speech is cancelled when the card unmounts, when `autoPlayAudio` goes false
(the carousel moved to another page), and via `stopSpeaking()` on the ref. The
`SpeechHandle` is kept in a ref and cancelled in each of those paths.

## AlbumScreen Changes

Two buttons are added to the existing `viewModeControls` row, which already
holds the emoji, undo, redo, and delete buttons and is rendered only when
`!isEditMode && !editingPage && pages.length > 0`.

### Speaker button

A circular green button with a filled speaker icon
(`MyIcon` `volume-high` from Ionicons, white on `#34A853`), matching the other
36×36 buttons in the row. Rendered only when the current page reports
`canSpeak` via the new `onSpeakableChange` callback, tracked in a
`pageSpeakable` state that resets on `onSnapToItem`. Pressing it calls
`playOrSpeak()` on the current page's ref.

### Auto-speak toggle

A second button in the same row showing `volume-high` when `autoSpeak` is on
and `volume-mute` when off, toggling `voice.setAutoSpeak`. It is global, not
per page, and is always visible in view mode regardless of page content, so the
user can find it from any page.

### Stop on navigation and mode change

`onSnapToItem` calls `stopSpeaking()` on the outgoing page's ref alongside the
existing `saveIfDirty` and `clearEmojiSelection`. `handleToggleEditMode`,
`handleEditPage`, and the home button handler call `TTS.stop()` before
proceeding.

## SettingsScreen Changes

Render `<VoiceSettingsPanel />` as a new section below the theme selector,
inside the existing `ScrollView`, with the same section heading treatment the
screen already uses.

## Error Handling

- TTS unavailable or `initialize()` rejecting: the service marks itself
  initialized anyway and every method becomes a logged no-op, mirroring
  IssieCalc. The speaker button still renders; pressing it does nothing
  audible. No alert is shown — a silent failure is preferable to an error
  dialog in a children's app.
- No voice installed for the detected language: `pickVoiceForLanguage` falls
  through to `setLanguage(lang)`, and the OS substitutes its default voice.
- `getAvailableVoices()` failing returns `[]`; the settings panel shows an
  empty list with the existing "no matches" message and the rate/pitch controls
  keep working.
- Empty or whitespace-only title: treated as no title, so `canSpeak` is false
  and the button is hidden.

## Testing

### Unit tests (Jest, `react-native-tts` mocked)

- `speakItems` derivation: tiles present → tile texts in source order; title
  only → single item; whitespace-only title → null; neither → null.
- `pickVoiceForLanguage`: preferred voice matching the detected language is
  kept; non-matching preferred voice is replaced by a same-language voice;
  no matching voice falls back to `setLanguage` only.
- `speakSequence`: emits indices in order, calls `onDone` once after the last
  item, and after `cancel()` emits `-1` and never calls `onDone`.
- `PreferencesService` round-trip: new fields persist; a preferences file
  written before this feature loads with the documented defaults.

### Manual verification on device

- Page with recorded audio: button plays the recording; tile taps seek as
  before; behaviour unchanged from today.
- Page with title only, no audio: button reads the title.
- Page with tiles only, no audio: button reads tiles in order, highlighting
  each; tapping one tile reads just that tile.
- Page with neither: speaker button hidden, auto-speak toggle still visible.
- Hebrew page with an English default voice selected: read by a Hebrew voice.
- Auto-speak off: nothing plays on page open, for both audio and TTS pages;
  the button still works.
- Rotation: buttons stay correctly placed in portrait and landscape.
- Navigating the carousel mid-speech stops speech and clears the highlight.
- RTL UI: settings panel rows and the control row lay out correctly.
