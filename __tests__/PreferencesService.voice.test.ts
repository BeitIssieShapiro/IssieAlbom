// In-memory stand-in for the filesystem so preference round-trips are testable.
// Must be `mock`-prefixed: jest.mock factories are hoisted above declarations,
// and only mock-prefixed names may be referenced from inside them.
const mockFiles: Record<string, string> = {};

jest.mock('react-native-fs', () => ({
  DocumentDirectoryPath: '/docs',
  exists: jest.fn((p: string) => Promise.resolve(p in mockFiles)),
  readFile: jest.fn((p: string) => Promise.resolve(mockFiles[p])),
  writeFile: jest.fn((p: string, c: string) => {
    mockFiles[p] = c;
    return Promise.resolve();
  }),
}));

import { PreferencesService, DEFAULT_VOICE_PREFERENCES } from '../src/services/PreferencesService';

const FILE = '/docs/preferences.json';

beforeEach(() => {
  Object.keys(mockFiles).forEach(k => delete mockFiles[k]);
});

test('voice preferences default when no preferences file exists', async () => {
  const v = await PreferencesService.getVoicePreferences();
  expect(v).toEqual(DEFAULT_VOICE_PREFERENCES);
});

test('a preferences file written before this feature loads with voice defaults', async () => {
  mockFiles[FILE] = JSON.stringify({ theme: 'girly', language: 'he' });

  expect(await PreferencesService.getVoicePreferences()).toEqual(DEFAULT_VOICE_PREFERENCES);
  expect(await PreferencesService.getAutoSpeakOnPageOpen()).toBe(true);
});

test('voice preferences round-trip with a voice per language', async () => {
  await PreferencesService.setVoicePreferences({
    voices: {
      he: { voiceId: 'he-1', language: 'he-IL' },
      en: { voiceId: 'en-1', language: 'en-US' },
    },
    rate: 0.7,
    pitch: 0.8,
  });

  expect(await PreferencesService.getVoicePreferences()).toEqual({
    voices: {
      he: { voiceId: 'he-1', language: 'he-IL' },
      en: { voiceId: 'en-1', language: 'en-US' },
    },
    rate: 0.7,
    pitch: 0.8,
  });
});

test('a preferences file using the old single-voice shape is migrated', async () => {
  // Before per-language voices, the file held one voiceId/language pair.
  // Move it into the slot for its own language rather than discarding it.
  mockFiles[FILE] = JSON.stringify({
    theme: 'girly',
    voice: { voiceId: 'he-1', language: 'he-IL', rate: 0.7, pitch: 0.8 },
  });

  const v = await PreferencesService.getVoicePreferences();
  expect(v.voices.he).toEqual({ voiceId: 'he-1', language: 'he-IL' });
  expect(v.rate).toBe(0.7);
  expect(v.pitch).toBe(0.8);
});

test('an old file with no voice chosen migrates to empty slots', async () => {
  mockFiles[FILE] = JSON.stringify({
    theme: 'girly',
    voice: { voiceId: null, language: null, rate: 0.3, pitch: 1.2 },
  });

  const v = await PreferencesService.getVoicePreferences();
  expect(v.voices).toEqual({});
  expect(v.rate).toBe(0.3);
  expect(v.pitch).toBe(1.2);
});

test('setting voice preferences preserves the existing theme', async () => {
  mockFiles[FILE] = JSON.stringify({ theme: 'sparkly', language: 'en' });

  await PreferencesService.setVoicePreferences(DEFAULT_VOICE_PREFERENCES);

  expect(await PreferencesService.getTheme()).toBe('sparkly');
  expect(await PreferencesService.getLanguage()).toBe('en');
});

test('auto-speak round-trips and defaults to true', async () => {
  expect(await PreferencesService.getAutoSpeakOnPageOpen()).toBe(true);

  await PreferencesService.setAutoSpeakOnPageOpen(false);
  expect(await PreferencesService.getAutoSpeakOnPageOpen()).toBe(false);

  await PreferencesService.setAutoSpeakOnPageOpen(true);
  expect(await PreferencesService.getAutoSpeakOnPageOpen()).toBe(true);
});
