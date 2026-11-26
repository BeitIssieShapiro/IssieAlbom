/**
 * @format
 */

import React from 'react';
import { AppRegistry, LogBox, Platform, Settings } from 'react-native';
import App from './src/App';
import { name as appName } from './app.json';
import { GlobalContext } from './src/contexts/GlobalContext';
import { initIssieSharedLang } from './src/issie-shared-lang';
import { initializeFirebase } from './src/firebase-config';

// In Detox e2e runs, Firebase's persistent WebSocket prevents the app from ever
// becoming idle, blocking Detox's element queries indefinitely.
const IS_E2E_RUN = __DEV__ && Platform.OS === 'ios' && !!Settings.get('e2e');

if (IS_E2E_RUN) {
  LogBox.ignoreAllLogs();
}

initIssieSharedLang();
if (!IS_E2E_RUN) {
  initializeFirebase();
}

function AppContainer(props) {
  const now = new Date();
  return (
    <GlobalContext.Provider
      value={{
        nativeStartTime: props.nativeStartTime ?? now.getTime(),
        url: props.url,
      }}>
      <App />
    </GlobalContext.Provider>
  );
}

AppRegistry.registerComponent(appName, () => AppContainer);
