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

  test('applies rate and pitch every time', async () => {
    await TTS.pickVoiceForLanguage('en', prefs({ rate: 0.7, pitch: 0.8 }));
    expect(NativeModules.TextToSpeech.setDefaultRate).toHaveBeenCalledWith(0.7, undefined);
    expect(anyTts.__getCalls().pitch).toEqual([0.8]);
  });
});

describe('setRate native signature', () => {
  // The native method is setDefaultRate:skipTransform:resolve:reject: where
  // skipTransform is (BOOL *) — a POINTER. Two separate failures are possible:
  //
  //  1. Passing only the rate leaves skipTransform unbound, shifting the
  //     promise blocks into the wrong parameter slots. The native reject path
  //     then sends -localizedDescription to a block → NSInvalidArgumentException.
  //  2. Passing a JS boolean makes the bridge try to convert it to BOOL*.
  //     RCTConvert has no converter for pointer types, so it throws
  //     "Objective C type BOOL is unsupported".
  //
  // Only null/undefined threads the needle: it fills the slot (fixing 1) and
  // passes as a null pointer without conversion (fixing 2). skipTransform is
  // marked "not used" natively, so a null pointer is harmless.
  test('passes undefined for the BOOL* skipTransform slot', async () => {
    await TTS.setRate(0.5);
    expect(NativeModules.TextToSpeech.setDefaultRate.mock.calls[0]).toHaveLength(2);
    expect(NativeModules.TextToSpeech.setDefaultRate.mock.calls[0][0]).toBe(0.5);
    expect(NativeModules.TextToSpeech.setDefaultRate.mock.calls[0][1]).toBeUndefined();
  });

  test('never passes a boolean, which the bridge cannot convert to BOOL*', async () => {
    await TTS.setRate(0.5);
    const skipTransform = NativeModules.TextToSpeech.setDefaultRate.mock.calls[0][1];
    expect(typeof skipTransform).not.toBe('boolean');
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
