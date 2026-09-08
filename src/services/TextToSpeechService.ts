import Tts from 'react-native-tts';

export interface Voice {
  id: string;
  name: string;
  language: string;
}

export interface SpeechHandle {
  cancel: () => void;
}

export interface VoicePreferences {
  voiceId: string | null;   // OS voice identifier, null = system default
  language: string | null;  // BCP-47 tag of the chosen voice, e.g. "he-IL"
  rate: number;             // 0.3 slow / 0.5 normal / 0.7 fast
  pitch: number;            // 0.8 low / 1.0 normal / 1.2 high
}

class TextToSpeechService {
  private initialized = false;
  private voicesCache: Voice[] | null = null;
  // Applied per-utterance via speak params — see setRate for why.
  private rate = 0.5;
  // `clear` lets a superseding sequence drop the previous one's highlight.
  private activeSequence: {
    cancelled: boolean;
    remove: () => void;
    clear: () => void;
  } | null = null;

  async initialize(): Promise<void> {
    if (this.initialized) return;
    try {
      await Tts.getInitStatus();
    } catch (error) {
      // TTS unavailable — mark initialized anyway so every call becomes a
      // logged no-op rather than throwing into the UI.
      console.error('[TTS] not available:', error);
    }
    this.initialized = true;
  }

  async speak(text: string): Promise<void> {
    // Only await initialization when it has not happened yet — awaiting
    // unconditionally would delay every utterance by an extra microtask hop.
    if (!this.initialized) await this.initialize();
    try {
      // Rate rides along per-utterance because setDefaultRate is unreachable
      // from JS (see setRate). The library's Options type demands iosVoiceId
      // and androidParams alongside rate, but the native code reads each key
      // independently and the JS wrapper forwards the object untouched, so a
      // rate-only object is correct at runtime. Cast past the too-strict type.
      Tts.speak(text, { rate: this.rate } as any);
    } catch (error) {
      console.error('[TTS] speak failed:', error);
    }
  }

  async stop(): Promise<void> {
    this.cancelActiveSequence();
    try {
      await Tts.stop();
    } catch {
      // stop rejects when nothing is playing — not an error
    }
  }

  /**
   * Record the speech rate. This deliberately does NOT call the native
   * setDefaultRate.
   *
   * setDefaultRate declares its second parameter as `skipTransform:(BOOL *)` —
   * a POINTER to BOOL. The TurboModule interop layer
   * (RCTInteropTurboModule.mm) converts @encode(BOOL) and the other
   * primitives, but has no case for pointer-to-BOOL, so any call falls through
   * to `throw ... "Objective C type BOOL is unsupported"`. No JS value can
   * satisfy that argument — true, false and undefined all fail — which makes
   * the method unreachable from JS in this library version.
   *
   * The rate is applied per-utterance instead: speak() takes an NSDictionary
   * `params` argument whose `rate` key the native code reads, and NSDictionary
   * converts without trouble. See speak() below.
   */
  async setRate(rate: number): Promise<void> {
    this.rate = this.clampRate(rate);
  }

  /**
   * Native requires rate strictly between AVSpeechUtteranceMinimumSpeechRate
   * (0.0) and AVSpeechUtteranceMaximumSpeechRate (1.0); anything else makes
   * speak() reject with "bad_rate" and nothing is spoken.
   */
  private clampRate(rate: number): number {
    if (!Number.isFinite(rate)) return 0.5;
    return Math.min(Math.max(rate, 0.01), 0.99);
  }

  async setPitch(pitch: number): Promise<void> {
    try {
      await Tts.setDefaultPitch(pitch);
    } catch (error) {
      console.error('[TTS] setPitch failed:', error);
    }
  }

  async setLanguage(language: string): Promise<void> {
    try {
      await Tts.setDefaultLanguage(language);
    } catch (error) {
      console.error('[TTS] setLanguage failed:', error);
    }
  }

  async setVoice(voiceId: string): Promise<void> {
    try {
      await Tts.setDefaultVoice(voiceId);
    } catch (error) {
      console.error('[TTS] setVoice failed:', error);
    }
  }

  async getAvailableVoices(): Promise<Voice[]> {
    if (this.voicesCache) return this.voicesCache;
    try {
      const voices = await Tts.voices();
      this.voicesCache = (voices || []).map((v: any) => ({
        id: v.id,
        name: v.name ?? v.id,
        language: v.language,
      }));
      return this.voicesCache;
    } catch (error) {
      console.error('[TTS] getAvailableVoices failed:', error);
      return [];
    }
  }

  /**
   * Resolve which voice speaks text in `lang` (a 2-letter code from
   * detectLanguageFromText), honouring the user's chosen voice when it matches
   * that language. Rate and pitch are applied in every case.
   */
  async pickVoiceForLanguage(lang: string, preferred: VoicePreferences): Promise<void> {
    await this.setRate(preferred.rate);
    await this.setPitch(preferred.pitch);

    if (preferred.voiceId && preferred.language?.toLowerCase().startsWith(lang.toLowerCase())) {
      await this.setLanguage(preferred.language);
      await this.setVoice(preferred.voiceId);
      return;
    }

    const voices = await this.getAvailableVoices();
    const match = voices.find(v => v.language?.toLowerCase().startsWith(lang.toLowerCase()));
    if (match) {
      await this.setLanguage(match.language);
      await this.setVoice(match.id);
      return;
    }

    // No installed voice for this language — let the OS substitute a default.
    await this.setLanguage(lang);
  }

  /**
   * Speak `text` as ONE utterance while reporting which word is currently
   * being spoken, so the caller can highlight it.
   *
   * Splitting the text into one utterance per word (as speakSequence does)
   * makes the engine pause at every word boundary, which sounds broken for a
   * sentence. Here the whole string is spoken continuously and the native
   * tts-progress event — AVSpeechSynthesizer's willSpeakRangeOfSpeechString —
   * supplies the character range of each word as it is reached. Mapping that
   * offset back to a word index gives per-word highlighting with natural
   * prosody.
   *
   * Word indices match a /\s+/ split of the same text, so they line up with
   * how TextElement splits a title for highlighting.
   */
  speakTextWithWordProgress(
    text: string,
    onIndexChange: (index: number) => void,
    onDone: () => void
  ): SpeechHandle {
    this.markInitialized();
    this.cancelActiveSequence();

    // Start offset of each word, for mapping a character location to a word.
    const wordStarts: number[] = [];
    const re = /\S+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) wordStarts.push(m.index);

    const state = {
      cancelled: false,
      remove: () => {},
      clear: () => onIndexChange(-1),
    };
    this.activeSequence = state;

    const wordIndexForLocation = (location: number): number => {
      // The last word whose start is at or before this location.
      let idx = 0;
      for (let i = 0; i < wordStarts.length; i++) {
        if (wordStarts[i] <= location) idx = i;
        else break;
      }
      return idx;
    };

    const onProgress = (event: { location: number }) => {
      if (state.cancelled) return;
      onIndexChange(wordIndexForLocation(event.location));
    };

    const onFinish = () => {
      if (state.cancelled) return;
      state.remove();
      if (this.activeSequence === state) this.activeSequence = null;
      onIndexChange(-1);
      onDone();
    };

    const progressSub: any = Tts.addEventListener('tts-progress', onProgress);
    const finishSub: any = Tts.addEventListener('tts-finish', onFinish);
    state.remove = () => {
      if (progressSub?.remove) progressSub.remove();
      else Tts.removeAllListeners('tts-progress');
      if (finishSub?.remove) finishSub.remove();
      else Tts.removeAllListeners('tts-finish');
    };

    this.speak(text);

    return {
      cancel: () => {
        if (state.cancelled) return;
        state.cancelled = true;
        state.remove();
        if (this.activeSequence === state) this.activeSequence = null;
        onIndexChange(-1);
        Tts.stop().catch(() => {});
      },
    };
  }

  /**
   * Speak items one at a time, reporting the index before each and -1 when the
   * sequence ends or is cancelled. Only one sequence runs at a time.
   */
  speakSequence(
    items: string[],
    onIndexChange: (index: number) => void,
    onDone: () => void
  ): SpeechHandle {
    this.markInitialized();
    this.cancelActiveSequence();

    const state = {
      cancelled: false,
      remove: () => {},
      clear: () => onIndexChange(-1),
    };
    this.activeSequence = state;

    if (items.length === 0) {
      this.activeSequence = null;
      onIndexChange(-1);
      onDone();
      return { cancel: () => {} };
    }

    let index = 0;

    const finish = () => {
      state.remove();
      if (this.activeSequence === state) this.activeSequence = null;
      onIndexChange(-1);
      onDone();
    };

    const onFinish = () => {
      if (state.cancelled) return;
      index += 1;
      if (index >= items.length) {
        finish();
        return;
      }
      onIndexChange(index);
      this.speak(items[index]);
    };

    const subscription: any = Tts.addEventListener('tts-finish', onFinish);
    state.remove = () => {
      if (subscription?.remove) subscription.remove();
      else Tts.removeAllListeners('tts-finish');
    };

    onIndexChange(0);
    this.speak(items[0]);

    return {
      cancel: () => {
        if (state.cancelled) return;
        state.cancelled = true;
        state.remove();
        if (this.activeSequence === state) this.activeSequence = null;
        onIndexChange(-1);
        Tts.stop().catch(() => {});
      },
    };
  }

  /**
   * Speech driven by native events must start synchronously, so mark the
   * service ready up front rather than letting the first speak() await
   * initialization (which would delay the first word by a microtask hop).
   * initialize() is idempotent and cheap once the flag is set.
   */
  private markInitialized(): void {
    if (this.initialized) return;
    this.initialized = true;
    Tts.getInitStatus().catch((error: unknown) =>
      console.error('[TTS] not available:', error)
    );
  }

  /** Drop any in-flight sequence, clearing its highlight, without calling onDone. */
  private cancelActiveSequence(): void {
    const active = this.activeSequence;
    if (!active || active.cancelled) return;
    active.cancelled = true;
    active.remove();
    active.clear();
    this.activeSequence = null;
  }

  /** Test-only: clear cached voices, init flag, and any active sequence. */
  __resetForTests(): void {
    this.initialized = false;
    this.voicesCache = null;
    this.activeSequence = null;
  }
}

export default new TextToSpeechService();
