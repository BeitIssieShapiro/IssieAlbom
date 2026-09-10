import Tts from 'react-native-tts';

export interface Voice {
  id: string;
  name: string;
  language: string;
}

export interface SpeechHandle {
  cancel: () => void;
}

/**
 * How long the final word stays highlighted when its progress event did not
 * arrive before tts-finish. Long enough to register visually, short enough not
 * to feel like a stall after the audio has stopped.
 */
const LAST_WORD_HOLD_MS = 350;

/**
 * Fallback speaking pace, used to time the final word when only one word was
 * reported and there is no observed pace to extrapolate from. Roughly matches
 * a normal rate on device (~90ms per character).
 */
const DEFAULT_MS_PER_CHAR = 90;

/** Floor for an estimated word duration, so very short words still register. */
const MIN_WORD_MS = 180;

/**
 * The tts-progress payload, which differs by platform:
 *
 * - iOS sends AVSpeechSynthesizer's willSpeakRangeOfSpeechString as
 *   `{location, length}` — an offset and a span.
 * - Android sends UtteranceProgressListener.onRangeStart as
 *   `{start, end, frame}` — two absolute offsets, and no `location`/`length`
 *   keys at all.
 *
 * Both are normalised to a character range before any word mapping happens.
 */
interface ProgressEvent {
  location?: number;
  length?: number;
  start?: number;
  end?: number;
}

/**
 * Normalise a platform tts-progress payload to `{location, length}`.
 *
 * Reading `location` off an Android event yields undefined, which poisons every
 * subsequent range comparison with NaN and makes word resolution fall through
 * to "last word" — highlighting only the final word for the whole readout.
 * Returns null for a payload carrying neither shape, so a malformed event is
 * skipped rather than moving the highlight somewhere arbitrary.
 */
function toCharacterRange(
  event: ProgressEvent
): { location: number; length: number } | null {
  // iOS. Checked first so its length — which may legitimately be 0 for an
  // empty range — is preserved exactly as reported.
  if (Number.isFinite(event.location)) {
    const location = event.location as number;
    const length = Number.isFinite(event.length) ? (event.length as number) : 1;
    return { location, length };
  }

  // Android. `end` is exclusive, so the span is end - start; guard against a
  // malformed event where end <= start by falling back to a 1-char range.
  if (Number.isFinite(event.start)) {
    const location = event.start as number;
    const end = Number.isFinite(event.end) ? (event.end as number) : location + 1;
    return { location, length: Math.max(end - location, 1) };
  }

  return null;
}

/** Languages the app can detect in page text and pick a voice for. */
export type SpeechLanguage = 'he' | 'ar' | 'en';

export const SPEECH_LANGUAGES: SpeechLanguage[] = ['he', 'ar', 'en'];

export interface VoiceChoice {
  voiceId: string;  // OS voice identifier
  language: string; // BCP-47 tag of that voice, e.g. "he-IL"
}

export interface VoicePreferences {
  /**
   * Chosen voice per language. Page text can be in any of these regardless of
   * the UI language, so one global voice is not enough — a Hebrew page must be
   * read by a Hebrew voice even when the user last picked an English one.
   * A missing entry means "use the first installed voice for that language".
   */
  voices: Partial<Record<SpeechLanguage, VoiceChoice>>;
  rate: number;   // 0.3 slow / 0.5 normal / 0.7 fast — global, not per language
  pitch: number;  // 0.8 low / 1.0 normal / 1.2 high — global, not per language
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
      // false = AVSpeechBoundaryImmediate, so speech cuts off now rather than
      // finishing the current word. Passing the argument explicitly matters:
      // the library's own wrapper forwards `undefined` here, and the native
      // parameter was (BOOL *) — an unconvertible pointer type that made every
      // stop() throw. patches/react-native-tts+4.1.1 changes it to plain BOOL.
      await Tts.stop(false);
    } catch {
      // stop rejects when nothing is playing — not an error
    }
  }

  /**
   * Record the speech rate. This deliberately does NOT call the native
   * setDefaultRate.
   *
   * setDefaultRate takes `skipTransform:(BOOL *)` upstream — a POINTER to
   * BOOL, which the TurboModule interop layer cannot convert (it handles
   * @encode(BOOL) and other primitives but has no pointer-to-BOOL case), so
   * every call threw "Objective C type BOOL is unsupported".
   *
   * patches/react-native-tts+4.1.1 fixes that signature, but the rate still
   * travels per-utterance through speak()'s NSDictionary `params` — one less
   * piece of behaviour depending on the patch, and it applies the rate at the
   * moment it is used rather than as hidden global state.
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

    const key = lang.toLowerCase() as SpeechLanguage;
    const voices = await this.getAvailableVoices();

    // The slot the user chose for this language — but only if that voice is
    // still installed. A voice can disappear when the user removes it in iOS
    // Settings, and asking for a missing identifier gives silence.
    const chosen = preferred.voices?.[key];
    if (chosen && voices.some(v => v.id === chosen.voiceId)) {
      await this.setLanguage(chosen.language);
      await this.setVoice(chosen.voiceId);
      return;
    }

    // Nothing chosen (or it is gone) — first installed voice for the language.
    const match = voices.find(v => v.language?.toLowerCase().startsWith(key));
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

    // Start offset and length of each word, for mapping a reported character
    // range back to the word being spoken.
    const wordStarts: number[] = [];
    const wordLengths: number[] = [];
    const re = /\S+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      wordStarts.push(m.index);
      wordLengths.push(m[0].length);
    }

    const state = {
      cancelled: false,
      remove: () => {},
      clear: () => onIndexChange(-1),
    };
    this.activeSequence = state;

    /**
     * Which word the range [location, location+length) is speaking.
     *
     * iOS reports the span it is about to utter, which often includes trailing
     * whitespace and can start on a space. Snapping to "the last word starting
     * at or before location" would re-light the PREVIOUS word in that case,
     * making the highlight trail the audio — so prefer the first word the range
     * actually overlaps, and only fall back to the preceding word when the
     * range overlaps nothing.
     */
    const wordIndexForRange = (location: number, length: number): number => {
      const end = location + Math.max(length, 1);

      for (let i = 0; i < wordStarts.length; i++) {
        const start = wordStarts[i];
        const wordEnd = start + wordLengths[i];
        if (start < end && wordEnd > location) return i;
      }

      // No overlap (a range sitting entirely in whitespace): use the word the
      // range is heading into, or the last one if it is past the end.
      for (let i = 0; i < wordStarts.length; i++) {
        if (wordStarts[i] >= location) return i;
      }
      return Math.max(wordStarts.length - 1, 0);
    };

    let lastReported = -1;
    let holdTimer: ReturnType<typeof setTimeout> | null = null;
    let catchUpTimer: ReturnType<typeof setTimeout> | null = null;
    // When the last reported word began, and its index, to estimate pace.
    let prevWordAt = 0;
    let prevWordIndex = -1;
    // Observed speaking speed, refined with each pair of reports.
    let msPerChar = DEFAULT_MS_PER_CHAR;

    const lastWordIndex = wordStarts.length - 1;

    const clearCatchUp = () => {
      if (catchUpTimer) {
        clearTimeout(catchUpTimer);
        catchUpTimer = null;
      }
    };

    const show = (index: number) => {
      lastReported = index;
      onIndexChange(index);
    };

    /** Estimated time to speak the word at `index`, from the observed pace. */
    const wordDurationMs = (index: number) =>
      Math.max(MIN_WORD_MS, Math.round(msPerChar * Math.max(wordLengths[index] ?? 1, 1)));

    /**
     * Light `from`, then each following word on a timer, up to but excluding
     * `until`. AVSpeechSynthesizer omits callbacks for some words entirely —
     * a known framework bug with no official workaround — so words inside a
     * gap are never reported and must be paced out from the speed observed so
     * far. See https://developer.apple.com/forums/thread/654747
     */
    const walkFrom = (from: number, until: number) => {
      if (state.cancelled || from >= until) return;
      show(from);
      const next = from + 1;
      if (next >= until) return;
      catchUpTimer = setTimeout(() => {
        catchUpTimer = null;
        walkFrom(next, until);
      }, wordDurationMs(from));
    };

    const onProgress = (event: ProgressEvent) => {
      if (state.cancelled) return;
      const range = toCharacterRange(event);
      if (!range) return;
      const next = wordIndexForRange(range.location, range.length);
      // Never move the highlight backwards: a range that resolves to an earlier
      // word would re-light something already spoken.
      if (next < lastReported) return;

      // This report supersedes any words still being paced out.
      clearCatchUp();

      const now = Date.now();

      // Refine the pace from how long the span since the previous report took,
      // divided by the characters actually spoken in it (which may cover more
      // than one word when callbacks were skipped).
      if (prevWordIndex >= 0 && now > prevWordAt) {
        let chars = 0;
        for (let i = prevWordIndex; i < next; i++) chars += wordLengths[i] ?? 0;
        if (chars > 0) msPerChar = (now - prevWordAt) / chars;
      }

      // Words between the last report and this one were skipped by the OS but
      // were spoken; show them in turn rather than jumping straight ahead.
      if (next > lastReported + 1 && lastReported >= 0) {
        walkFrom(lastReported + 1, next);
      }

      show(next);
      prevWordAt = now;
      prevWordIndex = next;

      // The final word is frequently the one omitted, and there is no later
      // report to trigger catch-up, so pace it out from here.
      if (next < lastWordIndex) {
        catchUpTimer = setTimeout(() => {
          catchUpTimer = null;
          if (state.cancelled || lastReported > next) return;
          walkFrom(next + 1, lastWordIndex + 1);
        }, wordDurationMs(next));
      }
    };

    const onFinish = () => {
      if (state.cancelled) return;
      clearCatchUp();
      state.remove();
      if (this.activeSequence === state) this.activeSequence = null;

      // tts-finish fires when the audio ends, but progress events cross the
      // bridge asynchronously — the final word's event can land after this one,
      // or never. Show that word before clearing, or it is never highlighted.
      const lastWord = wordStarts.length - 1;
      if (lastWord >= 0 && lastReported < lastWord) {
        onIndexChange(lastWord);
        // Clearing in the same tick would let React batch both updates and the
        // word would never paint, so hold it briefly first.
        holdTimer = setTimeout(() => {
          holdTimer = null;
          onIndexChange(-1);
          onDone();
        }, LAST_WORD_HOLD_MS);
        return;
      }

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
        // Drop pending timers, or they would move the highlight or call onDone
        // after this sequence was already cancelled.
        if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
        clearCatchUp();
        if (this.activeSequence === state) this.activeSequence = null;
        onIndexChange(-1);
        Tts.stop(false).catch(() => {});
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
        Tts.stop(false).catch(() => {});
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
