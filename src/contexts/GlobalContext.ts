import React from 'react';

interface GlobalContextType {
  nativeStartTime?: number;
  /** iOS: the file that launched the app (Linking.getInitialURL() is empty under the scene lifecycle) */
  url?: string;
}

export const GlobalContext = React.createContext<GlobalContextType | null>(null);
