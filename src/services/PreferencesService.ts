import RNFS from 'react-native-fs';
import { ThemeName } from '../theme/colors';
import { LanguageCode } from '../i18n/types';
import type { VoicePreferences } from './TextToSpeechService';

const PREFERENCES_FILE = `${RNFS.DocumentDirectoryPath}/preferences.json`;

export type { VoicePreferences };

export const DEFAULT_VOICE_PREFERENCES: VoicePreferences = {
  voiceId: null,
  language: null,
  rate: 0.5,
  pitch: 1.0,
};

export interface Preferences {
  theme: ThemeName;
  language?: LanguageCode;
  voice?: VoicePreferences;
  autoSpeakOnPageOpen?: boolean;
}

const DEFAULT_PREFERENCES: Preferences = {
  theme: 'girly',
  language: undefined, // Will be detected from device
  voice: DEFAULT_VOICE_PREFERENCES,
  autoSpeakOnPageOpen: true,
};

export const PreferencesService = {
  /**
   * Load preferences from disk
   */
  async loadPreferences(): Promise<Preferences> {
    try {
      const exists = await RNFS.exists(PREFERENCES_FILE);
      if (!exists) {
        console.log('[PreferencesService] No preferences file found, using defaults');
        return DEFAULT_PREFERENCES;
      }

      const content = await RNFS.readFile(PREFERENCES_FILE, 'utf8');
      const preferences = JSON.parse(content) as Preferences;

      console.log('[PreferencesService] Loaded preferences:', preferences);
      return preferences;
    } catch (error) {
      console.error('[PreferencesService] Failed to load preferences:', error);
      return DEFAULT_PREFERENCES;
    }
  },

  /**
   * Save preferences to disk
   */
  async savePreferences(preferences: Preferences): Promise<void> {
    try {
      const content = JSON.stringify(preferences, null, 2);
      await RNFS.writeFile(PREFERENCES_FILE, content, 'utf8');
      console.log('[PreferencesService] Saved preferences:', preferences);
    } catch (error) {
      console.error('[PreferencesService] Failed to save preferences:', error);
      throw error;
    }
  },

  /**
   * Update theme preference
   */
  async setTheme(theme: ThemeName): Promise<void> {
    const preferences = await this.loadPreferences();
    preferences.theme = theme;
    await this.savePreferences(preferences);
  },

  /**
   * Get current theme preference
   */
  async getTheme(): Promise<ThemeName> {
    const preferences = await this.loadPreferences();
    return preferences.theme;
  },

  /**
   * Update language preference
   */
  async setLanguage(language: LanguageCode): Promise<void> {
    const preferences = await this.loadPreferences();
    preferences.language = language;
    await this.savePreferences(preferences);
  },

  /**
   * Get current language preference
   */
  async getLanguage(): Promise<LanguageCode | undefined> {
    const preferences = await this.loadPreferences();
    return preferences.language;
  },

  /**
   * Update voice (TTS) preferences
   */
  async setVoicePreferences(voice: VoicePreferences): Promise<void> {
    const preferences = await this.loadPreferences();
    preferences.voice = voice;
    await this.savePreferences(preferences);
  },

  /**
   * Get voice (TTS) preferences, falling back to defaults for older files
   */
  async getVoicePreferences(): Promise<VoicePreferences> {
    const preferences = await this.loadPreferences();
    return { ...DEFAULT_VOICE_PREFERENCES, ...(preferences.voice ?? {}) };
  },

  /**
   * Update whether page content is spoken automatically when a page opens
   */
  async setAutoSpeakOnPageOpen(on: boolean): Promise<void> {
    const preferences = await this.loadPreferences();
    preferences.autoSpeakOnPageOpen = on;
    await this.savePreferences(preferences);
  },

  /**
   * Get auto-speak setting; defaults to true to preserve the previous
   * behaviour where recorded audio auto-played on page open
   */
  async getAutoSpeakOnPageOpen(): Promise<boolean> {
    const preferences = await this.loadPreferences();
    return preferences.autoSpeakOnPageOpen ?? true;
  },
};
