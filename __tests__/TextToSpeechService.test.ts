jest.mock('react-native-tts');
jest.mock('react-native', () => ({
  NativeModules: { TextToSpeech: { setDefaultRate: jest.fn(() => Promise.resolve()) } },
}));

import Tts from 'react-native-tts';
import { NativeModules } from 'react-native';
import TTS, { VoicePreferences } from '../src/services/TextToSpeechService';

const anyTts = Tts as any;

const VOICES = [
  { id: 'en-1', name: 'Samantha', language: 'en-US' },
  { id: 'he-1', name: 'Carmit', language: 'he-IL' },
  { id: 'he-2', name: 'Carmit Two', language: 'he-IL' },
];

const prefs = (over: Partial<VoicePreferences> = {}): VoicePreferences => ({
  voices: {}, rate: 0.5, pitch: 1.0, ...over,
});

beforeEach(() => {
  anyTts.__reset();
  anyTts.__setVoices(VOICES);
  TTS.__resetForTests();
});

describe('pickVoiceForLanguage', () => {
  // Voices are chosen per language: a Hebrew page uses the Hebrew slot even if
  // the user was last configuring English. Each slot holds the voice id and
  // its full BCP-47 tag.
  test('uses the slot for the detected language', async () => {
    await TTS.pickVoiceForLanguage('he', prefs({
      voices: {
        he: { voiceId: 'he-2', language: 'he-IL' },
        en: { voiceId: 'en-1', language: 'en-US' },
      },
    }));
    expect(anyTts.__getCalls().voice).toEqual(['he-2']);
    expect(anyTts.__getCalls().language).toEqual(['he-IL']);
  });

  test('a slot for another language is ignored', async () => {
    // Only English is configured, but the text is Hebrew — fall back to the
    // first installed Hebrew voice, not the English one.
    await TTS.pickVoiceForLanguage('he', prefs({
      voices: { en: { voiceId: 'en-1', language: 'en-US' } },
    }));
    expect(anyTts.__getCalls().voice).toEqual(['he-1']);
    expect(anyTts.__getCalls().language).toEqual(['he-IL']);
  });

  test('an empty slot falls back to the first installed voice for that language', async () => {
    await TTS.pickVoiceForLanguage('he', prefs());
    expect(anyTts.__getCalls().voice).toEqual(['he-1']);
    expect(anyTts.__getCalls().language).toEqual(['he-IL']);
  });

  test('falls back to setting the language only when no voice matches', async () => {
    await TTS.pickVoiceForLanguage('ar', prefs({
      voices: { en: { voiceId: 'en-1', language: 'en-US' } },
    }));
    expect(anyTts.__getCalls().voice).toEqual([]);
    expect(anyTts.__getCalls().language).toEqual(['ar']);
  });

  test('a stale slot naming an uninstalled voice falls back gracefully', async () => {
    await TTS.pickVoiceForLanguage('he', prefs({
      voices: { he: { voiceId: 'he-removed', language: 'he-IL' } },
    }));
    // he-removed is not in the installed list, so use an installed Hebrew voice
    expect(anyTts.__getCalls().voice).toEqual(['he-1']);
  });

  test('applies pitch natively and carries rate to the next utterance', async () => {
    await TTS.pickVoiceForLanguage('en', prefs({ rate: 0.7, pitch: 0.8 }));
    expect(anyTts.__getCalls().pitch).toEqual([0.8]);
    // The rate travels per-utterance via speak params, not setDefaultRate.
    await TTS.speak('hi');
    expect(anyTts.speak).toHaveBeenCalledWith('hi', { rate: 0.7 });
  });
});

describe('rate handling', () => {
  // setDefaultRate took skipTransform as (BOOL *) upstream — a pointer the
  // TurboModule interop layer cannot convert, so every call threw. The patch
  // in patches/ fixes that signature, but the rate still travels per-utterance
  // through speak()'s NSDictionary params: one less behaviour depending on the
  // patch, and the rate is applied where it is used rather than as global
  // state. So setRate records the value and speak() applies it.
  test('setRate stores the value instead of calling setDefaultRate', async () => {
    await TTS.setRate(0.7);
    expect(NativeModules.TextToSpeech.setDefaultRate).not.toHaveBeenCalled();
  });

  test('speak applies the stored rate through speak params', async () => {
    await TTS.setRate(0.7);
    await TTS.speak('hello');
    expect(anyTts.speak).toHaveBeenCalledWith('hello', { rate: 0.7 });
  });

  test('sequences carry the rate on every utterance', async () => {
    await TTS.setRate(0.3);
    TTS.speakSequence(['one', 'two'], () => {}, jest.fn());
    await Promise.resolve();
    expect(anyTts.speak).toHaveBeenLastCalledWith('one', { rate: 0.3 });

    anyTts.__emitFinish();
    await Promise.resolve();
    expect(anyTts.speak).toHaveBeenLastCalledWith('two', { rate: 0.3 });
  });

  test('a rate outside the native bounds is clamped, since native rejects it', async () => {
    // Native requires rate > AVSpeechUtteranceMinimumSpeechRate (0.0) and
    // < AVSpeechUtteranceMaximumSpeechRate (1.0), strictly, or it rejects
    // the promise with "bad_rate".
    await TTS.setRate(0);
    await TTS.speak('a');
    const [, params] = anyTts.speak.mock.calls[anyTts.speak.mock.calls.length - 1];
    expect(params.rate).toBeGreaterThan(0);
    expect(params.rate).toBeLessThan(1);

    await TTS.setRate(5);
    await TTS.speak('b');
    const [, params2] = anyTts.speak.mock.calls[anyTts.speak.mock.calls.length - 1];
    expect(params2.rate).toBeLessThan(1);
    expect(params2.rate).toBeGreaterThan(0);
  });
});

describe('stop', () => {
  // The library's stop() declares onWordBoundary as (BOOL *) — the same
  // unconvertible pointer type as setDefaultRate — so on iOS every call threw
  // "Objective C type BOOL is unsupported", surfacing as an uncaught error
  // whenever a page was swiped mid-readout. patches/react-native-tts+4.1.1
  // changes the native signature to plain BOOL; passing false there means
  // AVSpeechBoundaryImmediate, which is the behaviour we want.
  test('stops immediately without throwing', async () => {
    await expect(TTS.stop()).resolves.toBeUndefined();
    expect(anyTts.stop).toHaveBeenCalledWith(false);
  });

  test('a stop failure never rejects into the caller', async () => {
    anyTts.stop.mockRejectedValueOnce(new Error('nothing playing'));
    await expect(TTS.stop()).resolves.toBeUndefined();
  });
});

describe('speakTextWithWordProgress', () => {
  // Speaking one word per utterance inserts an audible pause at every word
  // boundary. Instead speak the whole string as ONE utterance and use the
  // native tts-progress event (AVSpeechSynthesizer's
  // willSpeakRangeOfSpeechString), which reports the character range of each
  // word as it is spoken. Natural prosody, still word-by-word highlighting.
  const TEXT = 'שלום כיתה א׳'; // offsets: שלום@0, כיתה@5, א׳@10

  test('speaks the whole text as a single utterance', async () => {
    TTS.speakTextWithWordProgress(TEXT, () => {}, jest.fn());
    await Promise.resolve();
    expect(anyTts.__getSpoken()).toEqual([TEXT]);
  });

  test('maps character offsets to word indices', async () => {
    const indices: number[] = [];
    TTS.speakTextWithWordProgress(TEXT, i => indices.push(i), jest.fn());
    await Promise.resolve();

    anyTts.__emitProgress(0, 4);   // שלום
    anyTts.__emitProgress(5, 4);   // כיתה
    anyTts.__emitProgress(10, 2);  // א׳
    expect(indices).toEqual([0, 1, 2]);
  });

  // iOS reports the range it is about to speak, which often spans the word plus
  // its trailing whitespace. Resolving such a range to "the last word starting
  // at or before this location" keeps the PREVIOUS word lit while the next one
  // is already being spoken — the highlight visibly trails the audio. Prefer
  // the word the range actually overlaps.
  test('a range covering a word and its trailing space maps to that word', async () => {
    const indices: number[] = [];
    TTS.speakTextWithWordProgress(TEXT, i => indices.push(i), jest.fn());
    await Promise.resolve();

    // "שלום " — word 0 plus the space (length 5, not 4)
    anyTts.__emitProgress(0, 5);
    // "כיתה " — word 1 plus the space
    anyTts.__emitProgress(5, 5);
    expect(indices).toEqual([0, 1]);
  });

  // Android's UtteranceProgressListener.onRangeStart reports {start, end,
  // frame} rather than iOS's {location, length}. Reading `location` off an
  // Android event yields undefined, every range comparison becomes NaN, and
  // resolution falls through to "last word" — so the whole readout highlights
  // only the final word. Both payload shapes must map to the same indices.
  test('maps Android {start,end} progress events to word indices', async () => {
    const indices: number[] = [];
    TTS.speakTextWithWordProgress(TEXT, i => indices.push(i), jest.fn());
    await Promise.resolve();

    anyTts.__emitProgressAndroid(0, 4);   // שלום
    anyTts.__emitProgressAndroid(5, 9);   // כיתה
    anyTts.__emitProgressAndroid(10, 12); // א׳
    expect(indices).toEqual([0, 1, 2]);
  });

  test('a range starting on whitespace maps forward, not back', async () => {
    const indices: number[] = [];
    TTS.speakTextWithWordProgress(TEXT, i => indices.push(i), jest.fn());
    await Promise.resolve();

    // Location 4 is the space between שלום and כיתה. Mapping it back to word 0
    // would re-light a word that has already been spoken.
    anyTts.__emitProgress(4, 5);
    expect(indices).toEqual([1]);
  });

  test('an offset inside a word still maps to that word', async () => {
    const indices: number[] = [];
    TTS.speakTextWithWordProgress(TEXT, i => indices.push(i), jest.fn());
    await Promise.resolve();

    anyTts.__emitProgress(6, 2); // middle of כיתה
    expect(indices).toEqual([1]);
  });

  // Measured on device: AVSpeechSynthesizer skips words. For
  // "שלום מה שלומך אתה" it reported words 0, 1 and 3 — never 2 — and for
  // "שלום מה שלומך" it reported 0 and 1 only. The skipped word is spoken
  // during the gap before the next event, so when a report jumps from word N
  // to word N+k the words in between must be filled in on a timer, paced by
  // the speed observed so far. This is not a last-word special case: the same
  // word was skipped mid-sentence and at the end.
  test('words skipped between two reports are filled in', async () => {
    jest.useFakeTimers();
    try {
      const indices: number[] = [];
      // 4 words: offsets 0, 5, 8, 14
      const FOUR = 'שלום מה שלומך אתה';
      TTS.speakTextWithWordProgress(FOUR, i => indices.push(i), jest.fn());
      await Promise.resolve();

      anyTts.__emitProgress(0, 4);    // word 0
      jest.advanceTimersByTime(363);
      anyTts.__emitProgress(5, 2);    // word 1
      jest.advanceTimersByTime(586);
      anyTts.__emitProgress(14, 3);   // word 3 — word 2 was never reported

      // Word 2 must have been shown during the gap, before word 3.
      expect(indices).toContain(2);
      expect(indices.indexOf(2)).toBeLessThan(indices.indexOf(3));
      expect(indices.indexOf(2)).toBeGreaterThan(indices.indexOf(1));
    } finally {
      jest.useRealTimers();
    }
  });

  test('a skipped word is not re-shown once the next report arrives', async () => {
    jest.useFakeTimers();
    try {
      const indices: number[] = [];
      const FOUR = 'שלום מה שלומך אתה';
      TTS.speakTextWithWordProgress(FOUR, i => indices.push(i), jest.fn());
      await Promise.resolve();

      anyTts.__emitProgress(0, 4);
      jest.advanceTimersByTime(363);
      anyTts.__emitProgress(5, 2);
      jest.advanceTimersByTime(586);
      anyTts.__emitProgress(14, 3);
      jest.advanceTimersByTime(2000);

      expect(indices.filter(i => i === 2)).toHaveLength(1);
      expect(indices.filter(i => i === 3)).toHaveLength(1);
    } finally {
      jest.useRealTimers();
    }
  });

  test('cancelling stops a catch-up walk in progress', async () => {
    jest.useFakeTimers();
    try {
      const indices: number[] = [];
      // Six words, so a skipped run takes several timer steps to walk.
      const LONG = 'aa bb cc dd ee ff';
      const handle = TTS.speakTextWithWordProgress(LONG, i => indices.push(i), jest.fn());
      await Promise.resolve();

      anyTts.__emitProgress(0, 2);   // word 0 — starts pacing toward the rest
      jest.advanceTimersByTime(300);
      const seen = indices.length;

      handle.cancel();
      jest.advanceTimersByTime(5000);

      // After cancelling, the only further report is the -1 clear.
      expect(indices.slice(seen).every(i => i === -1)).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  test('the final word is filled in when it is the one skipped', async () => {
    jest.useFakeTimers();
    try {
      const indices: number[] = [];
      TTS.speakTextWithWordProgress(TEXT, i => indices.push(i), jest.fn());
      await Promise.resolve();

      anyTts.__emitProgress(0, 4);
      jest.advanceTimersByTime(400);
      anyTts.__emitProgress(5, 4);

      jest.advanceTimersByTime(2000);
      expect(indices).toContain(2);
    } finally {
      jest.useRealTimers();
    }
  });

  test('the last word is highlighted even if its progress event is late', async () => {
    const indices: number[] = [];
    TTS.speakTextWithWordProgress(TEXT, i => indices.push(i), jest.fn());
    await Promise.resolve();

    anyTts.__emitProgress(0, 4);  // שלום
    anyTts.__emitProgress(5, 4);  // כיתה — third word's event never arrives
    anyTts.__emitFinish();
    await Promise.resolve();

    // The final word is shown on finish; the clear follows after the hold.
    expect(indices).toContain(2);
    expect(indices[indices.length - 1]).toBe(2);
  });

  test('the last word is held briefly before the highlight clears', async () => {
    jest.useFakeTimers();
    try {
      const indices: number[] = [];
      const onDone = jest.fn();
      TTS.speakTextWithWordProgress(TEXT, i => indices.push(i), onDone);
      await Promise.resolve();

      anyTts.__emitProgress(0, 4);
      anyTts.__emitFinish();

      // Straight after finish the last word is showing, not cleared — clearing
      // in the same tick would let React batch the updates and never paint it.
      expect(indices[indices.length - 1]).toBe(2);
      expect(onDone).not.toHaveBeenCalled();

      jest.runAllTimers();
      expect(indices[indices.length - 1]).toBe(-1);
      expect(onDone).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  test('cancelling during the last-word hold drops the pending clear', async () => {
    jest.useFakeTimers();
    try {
      const onDone = jest.fn();
      const handle = TTS.speakTextWithWordProgress(TEXT, () => {}, onDone);
      await Promise.resolve();

      anyTts.__emitProgress(0, 4);
      anyTts.__emitFinish();   // starts the hold timer
      handle.cancel();
      jest.runAllTimers();

      // The hold's callback must not fire after cancellation.
      expect(onDone).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  test('a word already highlighted is not re-reported on finish', async () => {
    const indices: number[] = [];
    TTS.speakTextWithWordProgress(TEXT, i => indices.push(i), jest.fn());
    await Promise.resolve();

    anyTts.__emitProgress(0, 4);
    anyTts.__emitProgress(5, 4);
    anyTts.__emitProgress(10, 2); // last word arrives in time
    anyTts.__emitFinish();
    await Promise.resolve();

    // 2 appears once, from its own progress event — not twice.
    expect(indices.filter(i => i === 2)).toHaveLength(1);
  });

  test('clears the highlight and reports done when the utterance finishes', async () => {
    jest.useFakeTimers();
    try {
      const indices: number[] = [];
      const onDone = jest.fn();
      TTS.speakTextWithWordProgress(TEXT, i => indices.push(i), onDone);
      await Promise.resolve();

      // Every word reported in time, so finish clears immediately with no hold.
      anyTts.__emitProgress(0, 4);
      anyTts.__emitProgress(5, 4);
      anyTts.__emitProgress(10, 2);
      anyTts.__emitFinish();

      expect(indices[indices.length - 1]).toBe(-1);
      expect(onDone).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  test('cancel stops progress updates and never calls onDone', async () => {
    const indices: number[] = [];
    const onDone = jest.fn();
    const handle = TTS.speakTextWithWordProgress(TEXT, i => indices.push(i), onDone);
    await Promise.resolve();

    handle.cancel();
    expect(indices[indices.length - 1]).toBe(-1);

    anyTts.__emitProgress(5, 4);
    expect(indices[indices.length - 1]).toBe(-1); // no new highlight after cancel
    expect(onDone).not.toHaveBeenCalled();
  });
});

describe('speakSequence', () => {
  test('speaks items in order, reporting each index, then done', async () => {
    const indices: number[] = [];
    const onDone = jest.fn();
    TTS.speakSequence(['one', 'two'], i => indices.push(i), onDone);
    await Promise.resolve();

    expect(anyTts.__getSpoken()).toEqual(['one']);
    expect(indices).toEqual([0]);

    anyTts.__emitFinish();
    await Promise.resolve();
    expect(anyTts.__getSpoken()).toEqual(['one', 'two']);
    expect(indices).toEqual([0, 1]);

    anyTts.__emitFinish();
    await Promise.resolve();
    expect(indices).toEqual([0, 1, -1]);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  test('cancel clears the highlight and never calls onDone', async () => {
    const indices: number[] = [];
    const onDone = jest.fn();
    const handle = TTS.speakSequence(['one', 'two'], i => indices.push(i), onDone);
    await Promise.resolve();

    handle.cancel();
    expect(indices[indices.length - 1]).toBe(-1);
    expect(onDone).not.toHaveBeenCalled();

    // A finish event after cancel must not resume the sequence
    anyTts.__emitFinish();
    await Promise.resolve();
    expect(anyTts.__getSpoken()).toEqual(['one']);
  });

  test('starting a new sequence cancels the previous one', async () => {
    const first: number[] = [];
    const firstDone = jest.fn();
    TTS.speakSequence(['a', 'b'], i => first.push(i), firstDone);
    await Promise.resolve();

    TTS.speakSequence(['c'], () => {}, jest.fn());
    await Promise.resolve();

    expect(first[first.length - 1]).toBe(-1);
    expect(firstDone).not.toHaveBeenCalled();
  });

  test('an empty item list finishes immediately', async () => {
    const onDone = jest.fn();
    TTS.speakSequence([], () => {}, onDone);
    await Promise.resolve();
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
