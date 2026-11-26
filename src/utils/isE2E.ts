// True when the app is launched by Detox.
// Checked at module evaluation time — before React renders — so we use the
// iOS NSUserDefaults that iOS populates from launch args (via NativeModules).
// IS_DETOX_TEST:true is set in .detoxrc.js launchArgs; iOS exposes it via
// RCTSettingsManager which backs RN's Settings module. The __detox__ global
// is a secondary fallback for Android and for future Detox versions.
import { Platform, NativeModules } from 'react-native';

function detectE2E(): boolean {
  // iOS: launch args are mirrored into NSUserDefaults, readable at JS start-up
  if (Platform.OS === 'ios') {
    try {
      const settings = NativeModules.RCTSettingsManager?.settings as Record<string, unknown> | undefined;
      if (settings?.IS_DETOX_TEST || settings?.e2e === '1') return true;
    } catch { /* ignore */ }
  }
  // Generic: Detox injects this global before each test case
  return typeof (global as any).__detox_currentTestName__ !== 'undefined';
}

export const IS_E2E: boolean = detectE2E();
