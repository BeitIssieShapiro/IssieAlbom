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

// e2e tests (Detox passes launch arguments as user defaults on iOS): no warning banner over the UI
if (__DEV__ && Platform.OS === 'ios' && Settings.get('e2e')) {
  LogBox.ignoreAllLogs();
}

initIssieSharedLang();
initializeFirebase();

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
