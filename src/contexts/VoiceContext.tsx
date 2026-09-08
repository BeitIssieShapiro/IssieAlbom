import React, { createContext, useContext, useState, useRef, useEffect, useCallback } from 'react';
import TTS, { Voice, SpeechHandle, VoicePreferences } from '../services/TextToSpeechService';
import { PreferencesService, DEFAULT_VOICE_PREFERENCES } from '../services/PreferencesService';
import { detectLanguageFromText } from '../utils/languageDetection';

export interface VoiceContextValue {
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
  speakSequence: (
    items: string[],
    onIndexChange: (i: number) => void,
    onDone: () => void
  ) => SpeechHandle;
  speakTextWithWordProgress: (
    text: string,
    onIndexChange: (i: number) => void,
    onDone: () => void
  ) => SpeechHandle;
  stop: () => void;
  testVoice: (voiceId: string, language: string) => void;
}

const VoiceContext = createContext<VoiceContextValue | null>(null);

const NO_OP_HANDLE: SpeechHandle = { cancel: () => {} };

export function VoiceProvider({ children }: { children: React.ReactNode }) {
  const [voiceId, setVoiceIdState] = useState<string | null>(DEFAULT_VOICE_PREFERENCES.voiceId);
  const [language, setLanguageState] = useState<string | null>(DEFAULT_VOICE_PREFERENCES.language);
  const [rate, setRateState] = useState(DEFAULT_VOICE_PREFERENCES.rate);
  const [pitch, setPitchState] = useState(DEFAULT_VOICE_PREFERENCES.pitch);
  const [autoSpeak, setAutoSpeakState] = useState(true);
  const [voices, setVoices] = useState<Voice[]>([]);
  const [voicesLoading, setVoicesLoading] = useState(true);

  // Refs mirror every value read inside speak/speakSequence, which run from
  // timers and from callbacks handed to child components. Reading state
  // directly there would capture stale values (see CLAUDE.md).
  const voiceIdRef = useRef(voiceId);
  const languageRef = useRef(language);
  const rateRef = useRef(rate);
  const pitchRef = useRef(pitch);
  const autoSpeakRef = useRef(autoSpeak);

  useEffect(() => { voiceIdRef.current = voiceId; }, [voiceId]);
  useEffect(() => { languageRef.current = language; }, [language]);
  useEffect(() => { rateRef.current = rate; }, [rate]);
  useEffect(() => { pitchRef.current = pitch; }, [pitch]);
  useEffect(() => { autoSpeakRef.current = autoSpeak; }, [autoSpeak]);

  // Load persisted settings, initialize TTS, fetch the voice list
  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const [prefs, auto] = await Promise.all([
          PreferencesService.getVoicePreferences(),
          PreferencesService.getAutoSpeakOnPageOpen(),
        ]);
        if (cancelled) return;

        voiceIdRef.current = prefs.voiceId;
        languageRef.current = prefs.language;
        rateRef.current = prefs.rate;
        pitchRef.current = prefs.pitch;
        autoSpeakRef.current = auto;

        setVoiceIdState(prefs.voiceId);
        setLanguageState(prefs.language);
        setRateState(prefs.rate);
        setPitchState(prefs.pitch);
        setAutoSpeakState(auto);

        await TTS.initialize();
        if (prefs.language) await TTS.setLanguage(prefs.language);
        if (prefs.voiceId) await TTS.setVoice(prefs.voiceId);

        const list = await TTS.getAvailableVoices();
        if (cancelled) return;
        setVoices(list);
      } catch (error) {
        console.error('[VoiceContext] init failed:', error);
      } finally {
        if (!cancelled) setVoicesLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, []);

  const currentPrefs = useCallback((): VoicePreferences => ({
    voiceId: voiceIdRef.current,
    language: languageRef.current,
    rate: rateRef.current,
    pitch: pitchRef.current,
  }), []);

  const persist = useCallback(() => {
    PreferencesService.setVoicePreferences(currentPrefs()).catch(e =>
      console.error('[VoiceContext] persist failed:', e)
    );
  }, [currentPrefs]);

  const setVoice = useCallback((id: string, lang: string) => {
    voiceIdRef.current = id;
    languageRef.current = lang;
    setVoiceIdState(id);
    setLanguageState(lang);
    TTS.setLanguage(lang);
    TTS.setVoice(id);
    persist();
  }, [persist]);

  const setRate = useCallback((r: number) => {
    rateRef.current = r;
    setRateState(r);
    TTS.setRate(r);
    persist();
  }, [persist]);

  const setPitch = useCallback((p: number) => {
    pitchRef.current = p;
    setPitchState(p);
    TTS.setPitch(p);
    persist();
  }, [persist]);

  const setAutoSpeak = useCallback((on: boolean) => {
    autoSpeakRef.current = on;
    setAutoSpeakState(on);
    if (!on) TTS.stop();
    PreferencesService.setAutoSpeakOnPageOpen(on).catch(e =>
      console.error('[VoiceContext] persist auto-speak failed:', e)
    );
  }, []);

  const speak = useCallback((text: string) => {
    const lang = detectLanguageFromText(text);
    // As in speakSequence: voice selection is best-effort, speech is not.
    TTS.pickVoiceForLanguage(lang, currentPrefs())
      .then(() => TTS.speak(text))
      .catch(e => {
        console.error('[VoiceContext] voice selection failed, speaking with default voice:', e);
        TTS.speak(text).catch(() => {});
      });
  }, [currentPrefs]);

  const speakSequence = useCallback((
    items: string[],
    onIndexChange: (i: number) => void,
    onDone: () => void
  ): SpeechHandle => {
    if (items.length === 0) {
      onDone();
      return NO_OP_HANDLE;
    }

    // Detect the language once for the whole sequence from the joined text.
    const lang = detectLanguageFromText(items.join(' '));

    // pickVoiceForLanguage is async, so the real handle does not exist yet.
    // Return a proxy that cancels the inner handle once it arrives, and
    // suppresses the sequence entirely if cancel lands first.
    let inner: SpeechHandle | null = null;
    let cancelledEarly = false;

    // Voice selection is best-effort: if it fails the OS still has a usable
    // default, so speak anyway rather than going silent. Recovering in .catch
    // (not just .then) keeps a voice-setup failure from swallowing the speech
    // and, with it, the highlight callbacks.
    const speakNow = () => {
      if (cancelledEarly) return;
      inner = TTS.speakSequence(items, onIndexChange, onDone);
    };

    TTS.pickVoiceForLanguage(lang, currentPrefs())
      .then(speakNow)
      .catch(e => {
        console.error('[VoiceContext] voice selection failed, speaking with default voice:', e);
        speakNow();
      });

    return {
      cancel: () => {
        cancelledEarly = true;
        inner?.cancel();
      },
    };
  }, [currentPrefs]);

  const speakTextWithWordProgress = useCallback((
    text: string,
    onIndexChange: (i: number) => void,
    onDone: () => void
  ): SpeechHandle => {
    if (!text.trim()) {
      onDone();
      return NO_OP_HANDLE;
    }

    const lang = detectLanguageFromText(text);

    // Same proxy-handle pattern as speakSequence: voice selection is async, so
    // the real handle does not exist yet, and voice failure must not silence
    // the speech.
    let inner: SpeechHandle | null = null;
    let cancelledEarly = false;

    const speakNow = () => {
      if (cancelledEarly) return;
      inner = TTS.speakTextWithWordProgress(text, onIndexChange, onDone);
    };

    TTS.pickVoiceForLanguage(lang, currentPrefs())
      .then(speakNow)
      .catch(e => {
        console.error('[VoiceContext] voice selection failed, speaking with default voice:', e);
        speakNow();
      });

    return {
      cancel: () => {
        cancelledEarly = true;
        inner?.cancel();
      },
    };
  }, [currentPrefs]);

  const stop = useCallback(() => {
    TTS.stop().catch(() => {});
  }, []);

  const testVoice = useCallback((id: string, lang: string) => {
    TTS.setLanguage(lang)
      .then(() => TTS.setVoice(id))
      .then(() => TTS.setRate(rateRef.current))
      .then(() => TTS.setPitch(pitchRef.current))
      .then(() => {
        const prefix = lang.split('-')[0].toLowerCase();
        const sample = prefix === 'he' ? 'שלום' : prefix === 'ar' ? 'مرحبا' : 'Hello';
        return TTS.speak(sample);
      })
      .catch(e => console.error('[VoiceContext] testVoice failed:', e));
  }, []);

  return (
    <VoiceContext.Provider value={{
      voiceId, language, rate, pitch, autoSpeak, voices, voicesLoading,
      setVoice, setRate, setPitch, setAutoSpeak,
      speak, speakSequence, speakTextWithWordProgress, stop, testVoice,
    }}>
      {children}
    </VoiceContext.Provider>
  );
}

export function useVoice(): VoiceContextValue {
  const ctx = useContext(VoiceContext);
  if (!ctx) throw new Error('useVoice must be used inside VoiceProvider');
  return ctx;
}
