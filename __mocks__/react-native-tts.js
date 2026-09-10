// Manual mock for react-native-tts. Records calls and lets tests drive the
// 'tts-finish' event that speakSequence depends on.
let finishListeners = [];
let progressListeners = [];
let spoken = [];
let calls = { rate: [], pitch: [], language: [], voice: [] };

const Tts = {
  getInitStatus: jest.fn(() => Promise.resolve('success')),
  speak: jest.fn(text => {
    spoken.push(text);
    return Promise.resolve();
  }),
  stop: jest.fn(() => Promise.resolve()),
  setDefaultPitch: jest.fn(p => {
    calls.pitch.push(p);
    return Promise.resolve();
  }),
  setDefaultLanguage: jest.fn(l => {
    calls.language.push(l);
    return Promise.resolve();
  }),
  setDefaultVoice: jest.fn(v => {
    calls.voice.push(v);
    return Promise.resolve();
  }),
  voices: jest.fn(() => Promise.resolve([])),
  addEventListener: jest.fn((event, cb) => {
    if (event === 'tts-finish') finishListeners.push(cb);
    if (event === 'tts-progress') progressListeners.push(cb);
    return {
      remove: () => {
        finishListeners = finishListeners.filter(f => f !== cb);
        progressListeners = progressListeners.filter(f => f !== cb);
      },
    };
  }),
  removeEventListener: jest.fn((event, cb) => {
    if (event === 'tts-finish') finishListeners = finishListeners.filter(f => f !== cb);
    if (event === 'tts-progress') progressListeners = progressListeners.filter(f => f !== cb);
  }),
  removeAllListeners: jest.fn(event => {
    if (event === 'tts-finish') finishListeners = [];
    if (event === 'tts-progress') progressListeners = [];
  }),

  // Test helpers
  __emitFinish: () => finishListeners.slice().forEach(cb => cb({})),
  // Simulate AVSpeechSynthesizer's willSpeakRangeOfSpeechString callback (iOS)
  __emitProgress: (location, length) =>
    progressListeners.slice().forEach(cb => cb({ location, length, utteranceId: 1 })),
  // Simulate Android's UtteranceProgressListener.onRangeStart, which reports
  // {start, end, frame} — no `location`/`length` keys at all.
  __emitProgressAndroid: (start, end) =>
    progressListeners
      .slice()
      .forEach(cb => cb({ start, end, frame: 0, utteranceId: '1' })),
  __getSpoken: () => spoken,
  __getCalls: () => calls,
  __setVoices: v => { Tts.voices.mockResolvedValue(v); },
  __reset: () => {
    finishListeners = [];
    progressListeners = [];
    spoken = [];
    calls = { rate: [], pitch: [], language: [], voice: [] };
    Tts.voices.mockResolvedValue([]);
    jest.clearAllMocks();
  },
};

module.exports = Tts;
module.exports.default = Tts;
