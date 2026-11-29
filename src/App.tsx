/**
 * IssieAlbum - Photo Album App
 * @format
 */

// Polyfills for PDF generation
import FastEncoder from 'react-native-fast-encoder';
import { Buffer } from 'buffer';

// Hermes ships TextEncoder/TextDecoder. Only fall back to react-native-fast-encoder when they are
// missing: on RN 0.88 its iOS JSI install fails (it checks NEW_ARCH_ENABLED, the podspec defines
// RCT_NEW_ARCH_ENABLED), so every decode() threw — which broke pdfkit's JPEG (EXIF) parsing and PDF export.
// @ts-ignore
if (typeof global.TextEncoder !== 'function') window.TextEncoder = FastEncoder;
// @ts-ignore
if (typeof global.TextDecoder !== 'function') window.TextDecoder = FastEncoder;

// Make Buffer available globally
if (typeof global !== 'undefined') {
  // @ts-ignore
  global.Buffer = Buffer;
}

import React, { useState, useEffect, useContext } from 'react';
import Share from 'react-native-share';
import RNFS from 'react-native-fs';
import { StatusBar, useColorScheme, View, Linking, Platform } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Album } from './types/Album';
import { AlbumService } from './services/AlbumService';
import { ImportService } from './services/ImportService';
import { BackupService } from './services/BackupService';
import { HomeScreen } from './screens/HomeScreen';
import { AlbumScreen } from './screens/AlbumScreen';
import { ThemeProvider, useTheme } from './contexts/ThemeContext';
import { LanguageProvider, useLanguage } from './contexts/LanguageContext';
import { VoiceProvider } from './contexts/VoiceContext';
import { GlobalRTLAlert, RTLAlertStatic } from './components/RTLAlert';
import FileCopyModule from './modules/FileCopyModule';
import { StorageCleanupService } from './services/StorageCleanupService';
import { PreferencesService } from './services/PreferencesService';
import { LANGUAGE_SETTINGS, loadLanguage, checkPackage, showPackageCheckAlert, IssieAlertHost } from '@beitissieshapiro/issie-shared';
import { GlobalContext } from './contexts/GlobalContext';
import { whenSplashClosed } from './utils/splash-state';

interface OpenedAlbum {
  album: Album;
  isFirstOpen: boolean;
}

function App() {
   React.useEffect(() => {

    PreferencesService.getLanguage().then(lang => {
      const setting =
        lang === 'he' ? LANGUAGE_SETTINGS.hebrew :
        lang === 'ar' ? LANGUAGE_SETTINGS.arabic :
        LANGUAGE_SETTINGS.english;
      loadLanguage(setting);
    });
  }, []);

  return (
    <ThemeProvider>
      <LanguageProvider>
        <VoiceProvider>
          <AppContent />
        </VoiceProvider>
      </LanguageProvider>
    </ThemeProvider>
  );
}

function AppContent() {
  const isDarkMode = useColorScheme() === 'dark';
  const [openedAlbum, setOpenedAlbum] = useState<OpenedAlbum | null>(null);
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const { colors } = useTheme();
  const { direction, t } = useLanguage();
  const globalContext = useContext(GlobalContext);

  // Run storage cleanup on startup (non-blocking)
  useEffect(() => {
    StorageCleanupService.runFullCleanup().catch(err =>
      console.warn('[App] Storage cleanup failed:', err)
    );
  }, []);

  // Handle incoming shared files or URLs
  useEffect(() => {
    const handleURL = async (event: { url: string }) => {
      console.log('[App] Received URL event:', event.url);

      // Convert content:// URI to file path if on Android
      let url = event.url;
      if (Platform.OS === 'android' && url.startsWith('content://')) {
        console.log('[App] Converting content:// URI to file path');
        try {
          url = await FileCopyModule.copyContentUriToTemp(url);
          console.log('[App] Copied to temp file:', url);
        } catch (error) {
          console.error('[App] Failed to copy content URI:', error);
          RTLAlertStatic.alert('Import Failed', 'Could not access shared file');
          return;
        }
      }

      // Check if it's a content URI or file URI pointing to a ZIP
      const isZipFile = url.endsWith('.zip') ||
                        url.includes('application/zip') ||
                        url.includes('application/x-zip-compressed');

      if (isZipFile) {
        try {
          // Handle file:// URIs - decode and remove prefix
          let zipPath = url;
          if (zipPath.startsWith('file://')) {
            zipPath = zipPath.replace('file://', '');
            zipPath = decodeURIComponent(zipPath);
          }

          console.log('[App] Processing file URI:', zipPath);

          const check = await checkPackage(RNFS, zipPath, 'issiealbum');
          if (!check.ok) {
            // another Issie app's file: say whose it is, offer to get/open that app
            showPackageCheckAlert(check, zipPath, 'issiealbum', p =>
              Share.open({ url: 'file://' + p, type: 'application/zip', failOnCancel: false }));
            return;
          }

          // Extract ZIP info to determine type
          const zipInfo = await ImportService.extractZipInfo(zipPath);

          if (zipInfo.metadata.exportType === 'backup') {
            // This is a backup - restore all albums
            RTLAlertStatic.alert(
              t('backup.restoreFromBackup'),
              t('backup.restoreFromBackup') + '?',
              [
                { text: t('home.cancel'), style: 'cancel' },
                {
                  text: t('backup.restoreFromBackup'),
                  onPress: async () => {
                    try {
                      console.log('[App] Starting backup restore');
                      const stats = await BackupService.restoreFromBackup(zipPath);

                      RTLAlertStatic.alert(
                        t('backup.restoreComplete'),
                        `${t('backup.albumsImported')}: ${stats.imported}\n${t('backup.albumsSkipped')}: ${stats.skipped}`
                      );

                      // Trigger album list refresh
                      setRefreshTrigger(prev => prev + 1);
                    } catch (error: any) {
                      console.error('[App] Restore failed:', error);
                      RTLAlertStatic.alert(
                        t('backup.restoreFailed'),
                        error.message || String(error)
                      );
                    }
                  },
                },
              ]
            );
          } else if (zipInfo.metadata.exportType === 'album') {
            // Import single album
            RTLAlertStatic.alert(
              t('import.importAlbum'),
              `Import album "${zipInfo.metadata.albumName}"?`,
              [
                { text: t('home.cancel'), style: 'cancel' },
                {
                  text: t('import.importAlbum'),
                  onPress: async () => {
                    try {
                      await ImportService.importAlbum(zipInfo);
                      RTLAlertStatic.alert(
                        t('import.importComplete'),
                        t('import.importComplete')
                      );
                      // Trigger album list refresh
                      setRefreshTrigger(prev => prev + 1);
                    } catch (error: any) {
                      console.error('[App] Import failed:', error);
                      RTLAlertStatic.alert(
                        t('import.importFailed'),
                        error.message || String(error)
                      );
                    }
                  },
                },
              ]
            );
          }
        } catch (error) {
          console.error('[App] Failed to handle ZIP file:', error);
          RTLAlertStatic.alert(
            'Import Failed',
            error instanceof Error ? error.message : String(error)
          );
        }
      }
    };

    // Listen for URL events (when app is already open)
    const subscription = Linking.addEventListener('url', handleURL);
    console.log('[App] URL listener registered');

    // Handle initial URL (when app is launched via share). On iOS it comes as the `url`
    // prop, as Linking.getInitialURL() is empty under the scene lifecycle.
    // Wait for the splash: an alert shown while it closes is dropped.
    whenSplashClosed()
      .then(() => globalContext?.url || Linking.getInitialURL())
      .then((url) => {
        console.log('[App] Initial URL check:', url);
        if (url) {
          handleURL({ url });
        }
      }).catch(err => {
        console.error('[App] Failed to get initial URL:', err);
      });

    return () => subscription.remove();
  }, [t]);

  const handleOpenAlbum = async (album: Album) => {
    try {
      const metadata = await AlbumService.getAlbumMetadata(album.id);
      setOpenedAlbum({
        album,
        isFirstOpen: !metadata.hasBeenViewed,
      });
    } catch (error) {
      console.error('Failed to open album:', error);
    }
  };

  return (
    <SafeAreaProvider>
      <SafeAreaView style={{width:"100%", height:"100%", backgroundColor:colors.headerBackground, zIndex:1, direction}}>
        <StatusBar barStyle={isDarkMode ? 'light-content' : 'dark-content'} />
        {openedAlbum ? (
          <AlbumScreen
            album={openedAlbum.album}
            isFirstOpen={openedAlbum.isFirstOpen}
            onBack={() => { setOpenedAlbum(null); setRefreshTrigger(prev => prev + 1); }}
          />
        ) : (
          <HomeScreen onOpenAlbum={handleOpenAlbum} refreshTrigger={refreshTrigger} />
        )}
      </SafeAreaView>
      <View style={{backgroundColor: colors.background, position:"absolute", bottom: 0, width:"100%", height: 200, zIndex:0}}/>
      <GlobalRTLAlert />
      <IssieAlertHost />
    </SafeAreaProvider>
  );
}

export default App;
