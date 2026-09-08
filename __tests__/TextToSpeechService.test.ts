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
  voiceId: null, language: null, rate: 0.5, pitch: 1.0, ...over,
});

beforeEach(() => {
  anyTts.__reset();
  anyTts.__setVoices(VOICES);
  TTS.__resetForTests();
});

describe('pickVoiceForLanguage', () => {
  test('keeps the preferred voice when it matches the detected language', async () => {
    await TTS.pickVoiceForLanguage('he', prefs({ voiceId: 'he-1', language: 'he-IL' }));
    expect(anyTts.__getCalls().voice).toEqual(['he-1']);
    expect(anyTts.__getCalls().language).toEqual(['he-IL']);
  });

  test('replaces a non-matching preferred voice with a same-language voice', async () => {
    await TTS.pickVoiceForLanguage('he', prefs({ voiceId: 'en-1', language: 'en-US' }));
    expect(anyTts.__getCalls().voice).toEqual(['he-1']);
    expect(anyTts.__getCalls().language).toEqual(['he-IL']);
  });

  test('falls back to setting the language only when no voice matches', async () => {
    await TTS.pickVoiceForLanguage('ar', prefs({ voiceId: 'en-1', language: 'en-US' }));
    expect(anyTts.__getCalls().voice).toEqual([]);
    expect(anyTts.__getCalls().language).toEqual(['ar']);
  });

  test('applies pitch natively and carries rate to the next utterance', async () => {
    await TTS.pickVoiceForLanguage('en', prefs({ rate: 0.7, pitch: 0.8 }));
    expect(anyTts.__getCalls().pitch).toEqual([0.8]);
    // Rate cannot go through setDefaultRate (unreachable BOOL* arg), so it is
    // stored and applied per-utterance instead.
    await TTS.speak('hi');
    expect(anyTts.speak).toHaveBeenCalledWith('hi', { rate: 0.7 });
  });
});

describe('rate handling', () => {
  // setDefaultRate declares skipTransform as (BOOL *) — a POINTER. The
  // TurboModule interop layer (RCTInteropTurboModule.mm) has cases for
  // @encode(BOOL) and other primitives but NONE for pointer-to-BOOL, so it
  // falls through to `throw ... "Objective C type BOOL is unsupported"`.
  // That means NO JS value can satisfy the argument — not true, not false,
  // not undefined. The method is simply unreachable from JS here.
  //
  // Instead the rate travels per-utterance: speak() takes an NSDictionary
  // params argument that the native code reads `rate` from, and NSDictionary
  // converts fine. So setRate only records the value and speak() applies it.
  test('setRate does not call the unreachable native setDefaultRate', async () => {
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

  test('an offset inside a word still maps to that word', async () => {
    const indices: number[] = [];
    TTS.speakTextWithWordProgress(TEXT, i => indices.push(i), jest.fn());
    await Promise.resolve();

    anyTts.__emitProgress(6, 2); // middle of כיתה
    expect(indices).toEqual([1]);
  });

  test('clears the highlight and reports done when the utterance finishes', async () => {
    const indices: number[] = [];
    const onDone = jest.fn();
    TTS.speakTextWithWordProgress(TEXT, i => indices.push(i), onDone);
    await Promise.resolve();

    anyTts.__emitProgress(0, 4);
    anyTts.__emitFinish();
    await Promise.resolve();

    expect(indices[indices.length - 1]).toBe(-1);
    expect(onDone).toHaveBeenCalledTimes(1);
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
