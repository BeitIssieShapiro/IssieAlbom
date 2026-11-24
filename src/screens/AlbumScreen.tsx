import React, { useCallback, useEffect, useState, useRef } from 'react';
import {
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  Dimensions,
  ActivityIndicator,
  Switch,
} from 'react-native';
import { RTLAlertStatic } from '../components/RTLAlert';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Carousel from 'react-native-reanimated-carousel';
import { Album, AlbumPage, HEADER_HEIGHT } from '../types/Album';
import { AlbumService } from '../services/AlbumService';
import { PageService } from '../services/PageService';
import { PageCard, PageCardRef } from '../components/PageCard';
import { PageEditorScreen } from './PageEditorScreen';
import { MyIcon } from '../common/icons';
import { spacing, borderRadius } from '../theme/colors';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../contexts/LanguageContext';
import { useVoice } from '../contexts/VoiceContext';
import { StorageCleanupService } from '../services/StorageCleanupService';


interface AlbumScreenProps {
  album: Album;
  isFirstOpen: boolean;
  onBack: () => void;
}

export function AlbumScreen({ album, isFirstOpen, onBack }: AlbumScreenProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { t, isRTL } = useLanguage();
  const [pages, setPages] = useState<AlbumPage[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isEditMode, setIsEditMode] = useState(false);
  const [editingPage, setEditingPage] = useState<AlbumPage | null>(null);
  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const [isDeletingPage, setIsDeletingPage] = useState(false);
  const [isCreatingPage, setIsCreatingPage] = useState(false);
  const [viewModeDirty, setViewModeDirty] = useState(false);
  const [viewModeCanUndo, setViewModeCanUndo] = useState(false);
  const [viewModeCanRedo, setViewModeCanRedo] = useState(false);
  const [emojiSelected, setEmojiSelected] = useState(false);
  // The current page is pinch-zoomed: one-finger drags pan the page, not the carousel
  const [pageZoomed, setPageZoomed] = useState(false);
  const [pageSpeakable, setPageSpeakable] = useState(false);
  const voice = useVoice();
  const carouselRef = useRef<any>(null);
  const hasAutoOpenedRef = useRef(false); // Track if we've auto-opened on first open
  const pageCardRefs = useRef<Map<string, React.RefObject<PageCardRef | null>>>(new Map());

  function getPageCardRef(pageId: string): React.RefObject<PageCardRef | null> {
    if (!pageCardRefs.current.has(pageId)) {
      pageCardRefs.current.set(pageId, React.createRef<PageCardRef>());
    }
    return pageCardRefs.current.get(pageId)!;
  }

  // Thumbnail generation state
  const [thumbnailPage, setThumbnailPage] = useState<AlbumPage | null>(null);
  const [capturingThumbnail, setCapturingThumbnail] = useState(false);
  const [readyToCapture, setReadyToCapture] = useState(false);
  const thumbnailCardRef = useRef<PageCardRef>(null);
  const thumbnailInProgressRef = useRef(false); // guard against concurrent captures

  // Track screen dimensions (updated on rotation)
  const [screenDimensions, setScreenDimensions] = useState(() => {
    const window = Dimensions.get('window');
    return { width: window.width, height: window.height };
  });

  // Helper functions for RTL carousel index conversion
  // In RTL, carousel data is reversed, so we need to convert between visual and actual indices
  const toCarouselIndex = useCallback((pageIndex: number) => {
    return isRTL ? pages.length - 1 - pageIndex : pageIndex;
  }, [isRTL, pages.length]);

  const fromCarouselIndex = useCallback((carouselIndex: number) => {
    return isRTL ? pages.length - 1 - carouselIndex : carouselIndex;
  }, [isRTL, pages.length]);

  // Listen for dimension changes (device rotation)
  useEffect(() => {
    const subscription = Dimensions.addEventListener('change', ({ window }) => {
      console.log('[AlbumScreen] Dimensions changed:', window);
      setScreenDimensions({ width: window.width, height: window.height });
    });

    return () => {
      subscription?.remove();
    };
  }, []);

  // useEffect: Load page for thumbnail capture
  useEffect(() => {
    if (!capturingThumbnail || !thumbnailPage) return;

    const loadPageForThumbnail = async () => {
      try {
        console.log('[AlbumScreen] Page loaded for thumbnail, signaling ready to capture');
        // Signal that page is rendered and ready to capture
        // Small delay to ensure React has finished rendering
        setTimeout(() => {
          setReadyToCapture(true);
        }, 100);
      } catch (error) {
        console.error('[AlbumScreen] Failed to prepare page for thumbnail:', error);
        setCapturingThumbnail(false);
        setThumbnailPage(null);
      }
    };

    loadPageForThumbnail();
  }, [capturingThumbnail, thumbnailPage]);

  // useEffect: Capture thumbnail when ready
  useEffect(() => {
    if (!readyToCapture) return;

    const captureThumbnail = async () => {
      try {
        if (thumbnailCardRef.current) {
          console.log('[AlbumScreen] Capturing thumbnail screenshot...');
          const screenshotUri = await thumbnailCardRef.current.captureScreenshot();
          console.log('[AlbumScreen] Screenshot captured:', screenshotUri);
          await AlbumService.generateThumbnail(album.id, screenshotUri);
          console.log('[AlbumScreen] Thumbnail saved successfully');
        } else {
          console.warn('[AlbumScreen] thumbnailCardRef is null, skipping capture');
        }
      } catch (error) {
        console.error('[AlbumScreen] Failed to generate thumbnail:', error);
        // Don't show error to user - thumbnail generation is non-critical
      } finally {
        setReadyToCapture(false);
        setCapturingThumbnail(false);
        setThumbnailPage(null);
      }
    };

    captureThumbnail();
  }, [readyToCapture, album.id]);

  // Trigger thumbnail generation
  const generateThumbnail = (page: AlbumPage) => {
    console.log('[AlbumScreen] Starting thumbnail generation for page:', page.pageNumber);
    setThumbnailPage(page);
    setCapturingThumbnail(true);
  };

  // Capture thumbnail directly from a live PageCard ref (no off-screen render needed)
  const generateThumbnailFromLiveCard = async (pageId: string) => {
    if (thumbnailInProgressRef.current) {
      console.log('[AlbumScreen] generateThumbnailFromLiveCard: already in progress, skipping');
      return;
    }
    const ref = pageCardRefs.current.get(pageId);
    if (!ref?.current) {
      console.warn('[AlbumScreen] generateThumbnailFromLiveCard: ref not available for', pageId);
      return;
    }
    thumbnailInProgressRef.current = true;
    try {
      console.log('[AlbumScreen] Capturing thumbnail from live card...');
      const screenshotUri = await ref.current.captureScreenshot();
      await AlbumService.generateThumbnail(album.id, screenshotUri);
      console.log('[AlbumScreen] Thumbnail saved from live card');
    } catch (error) {
      console.error('[AlbumScreen] Failed to generate thumbnail from live card:', error);
    } finally {
      thumbnailInProgressRef.current = false;
    }
  };

  const loadPages = useCallback(async () => {
    try {
      const loadedPages = await PageService.getPages(album.id);
      setPages(loadedPages);
      return loadedPages;
    } catch (error) {
      console.error('Failed to load pages:', error);
      RTLAlertStatic.alert(t('home.error'), t('album.errorLoadPages'));
      return [];
    }
  }, [album.id, t]);

  useEffect(() => {
    const init = async () => {
      setIsLoading(true);
      await loadPages();
      setIsLoading(false);

      // Mark album as viewed after first open
      if (isFirstOpen) {
        await AlbumService.markAlbumAsViewed(album.id);
      }
    };
    init();
  }, [loadPages, isFirstOpen, album.id]);

  // Open first page in editor on first open (only once)
  useEffect(() => {
    if (isFirstOpen && pages.length > 0 && !editingPage && !hasAutoOpenedRef.current) {
      console.log('[AlbumScreen] First open - opening first page in editor');
      setEditingPage(pages[0]);
      setIsEditMode(false); // Don't show edit mode UI, go straight to editor
      hasAutoOpenedRef.current = true; // Mark that we've auto-opened
    }
  }, [isFirstOpen, pages, editingPage]);

  const handlePagePress = (page: AlbumPage) => {
    // In view mode, clicking does nothing
    // In edit mode, clicking also does nothing (use menu for actions)
  };

  const handleEditPage = async (page: AlbumPage) => {
    voice.stop();
    const ref = pageCardRefs.current.get(page.id);
    const saved = await ref?.current?.saveIfDirty();
    ref?.current?.clearEmojiSelection();
    setEmojiSelected(false);
    if (saved) {
      // saveIfDirty triggered loadPages — fetch the refreshed version for the editor
      const refreshedPages = await PageService.getPages(album.id);
      setEditingPage(refreshedPages.find(p => p.id === page.id) ?? page);
    } else {
      setEditingPage(page);
    }
  };

  const handleEditorSave = async (updatedPage: AlbumPage, shouldExit: boolean = false) => {
    const wasFirstPage = updatedPage.pageNumber === 1;

    try {
      await PageService.updatePage(album.id, updatedPage);
      const freshPages = await loadPages();

      // Keep editingPage in sync with the freshly loaded version,
      // but only if user hasn't already navigated to a different page
      if (!shouldExit && freshPages.length > 0) {
        const freshPage = freshPages.find(p => p.id === updatedPage.id);
        if (freshPage) {
          setEditingPage(prev => prev?.id === updatedPage.id ? freshPage : prev);
        }
      }
    } catch (error) {
      console.error('Failed to save page:', error);
      RTLAlertStatic.alert(t('home.error'), t('album.errorSavePage'));
    }

    // Only exit edit mode if explicitly requested
    if (shouldExit) {
      setEditingPage(null);
    }

    // Regenerate thumbnail whenever page 1 is saved
    if (wasFirstPage) {
      console.log('[AlbumScreen] First page saved, will generate thumbnail, capturingThumbnail:', capturingThumbnail);
      if (shouldExit) {
        // Edit mode exit: use off-screen card (page no longer in carousel)
        generateThumbnail(updatedPage);
      } else {
        // View mode save: capture directly from live carousel card
        await generateThumbnailFromLiveCard(updatedPage.id);
      }
    }
  };

  const handleNavigatePage = async (pageId: string) => {
    // Find the new page from the latest loaded state; fall back to a fresh disk read if not found
    let newPage = pages.find(p => p.id === pageId);
    if (!newPage) {
      const freshPages = await loadPages();
      newPage = freshPages.find(p => p.id === pageId);
    }
    if (newPage) {
      setEditingPage(newPage);
    }
  };

  const handleCreatePageFromEditor = async (afterPageNumber: number) => {
    setIsCreatingPage(true);
    const startTime = Date.now();
    try {
      const newPage = await PageService.createPage(album.id, afterPageNumber);
      const refreshedPages = await loadPages();
      const createdPage = refreshedPages.find(p => p.id === newPage.id);
      if (createdPage) {
        setEditingPage(createdPage);
        setCurrentPageIndex(refreshedPages.findIndex(p => p.id === newPage.id));
      }
    } catch (error) {
      console.error('Failed to create page:', error);
      RTLAlertStatic.alert(t('home.error'), t('album.errorCreatePage'));
    } finally {
      // Ensure at least 1 second has elapsed
      const elapsed = Date.now() - startTime;
      const remainingTime = Math.max(0, 1000 - elapsed);
      await new Promise(resolve => setTimeout(resolve, remainingTime));
      setIsCreatingPage(false);
    }
  };

  const handleMovePageFromEditor = async (direction: 'prev' | 'next') => {
    if (!editingPage) return;
    await PageService.movePage(album.id, editingPage.id, direction);
    const refreshedPages = await loadPages();
    const movedPage = refreshedPages.find(p => p.id === editingPage.id);
    if (movedPage) {
      setEditingPage(movedPage);
      setCurrentPageIndex(refreshedPages.findIndex(p => p.id === editingPage.id));
    }
  };

  const handleEditorDiscard = () => {
    setEditingPage(null);
  };

  const handleDeletePageFromEditor = async (pageId: string) => {
    setIsDeletingPage(true);
    const startTime = Date.now();
    try {
      const currentPageIndex = pages.findIndex(p => p.id === pageId);
      await PageService.deletePage(album.id, pageId);
      const refreshedPages = await PageService.getPages(album.id);

      // Stay in edit mode - navigate to another page
      if (refreshedPages.length > 0) {
        // Try to stay at the same index, or go to previous if we deleted the last page
        const newIndex = Math.min(currentPageIndex, refreshedPages.length - 1);
        setEditingPage(refreshedPages[newIndex]);
      } else {
        // No pages left, exit edit mode
        setEditingPage(null);
      }

      // Update pages state
      const remainingPages = await loadPages();
      setCurrentPageIndex(prev => Math.min(prev, Math.max(0, remainingPages.length - 1)));
      // Clean up orphaned attachment files
      StorageCleanupService.cleanupAlbum(album.id).catch(() => {});
    } catch (error) {
      console.error('Failed to delete page:', error);
      RTLAlertStatic.alert(t('home.error'), t('album.errorDeletePage'));
    } finally {
      // Ensure at least 1 second has elapsed
      const elapsed = Date.now() - startTime;
      const remainingTime = Math.max(0, 1000 - elapsed);
      await new Promise(resolve => setTimeout(resolve, remainingTime));
      setIsDeletingPage(false);
    }
  };

  const handleToggleEditMode = () => {
    if (!isEditMode) {
      // Entering edit mode - open the current page in editor
      if (pages.length > 0) {
        const safeIndex = Math.min(currentPageIndex, pages.length - 1);
        handleEditPage(pages[safeIndex]);
      }
    } else {
      // Exiting edit mode
      setIsEditMode(false);
    }
  };

  // PanResponder is no longer needed - carousel handles gestures

  // If editing a page, show the editor instead of the album view
  if (editingPage) {
    return (
      <>
        <PageEditorScreen
          page={editingPage}
          albumId={album.id}
          onSave={handleEditorSave}
          onDiscard={handleEditorDiscard}
          pages={pages}
          onNavigatePage={handleNavigatePage}
          onCreatePage={handleCreatePageFromEditor}
          onDeletePage={handleDeletePageFromEditor}
          onMovePage={handleMovePageFromEditor}
        />
        {/* Loading overlay for page operations */}
        {isDeletingPage && (
          <View style={styles.loadingOverlay}>
            <View style={styles.overlayContent}>
              <ActivityIndicator size="large" color={colors.primary} />
              <Text allowFontScaling={false} style={styles.overlayText}>{t('album.deletingPage')}</Text>
            </View>
          </View>
        )}
        {isCreatingPage && (
          <View style={styles.loadingOverlay}>
            <View style={styles.overlayContent}>
              <ActivityIndicator size="large" color={colors.primary} />
              <Text allowFontScaling={false} style={styles.overlayText}>{t('album.creatingPage')}</Text>
            </View>
          </View>
        )}
      </>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { backgroundColor: colors.headerBackground }]}>
        {/* Start side (Left in LTR, Right in RTL): Home + Edit buttons */}
        <View style={styles.headerLeft}>
          <TouchableOpacity testID="album-home-btn" style={[styles.backButton, { backgroundColor: colors.cardBackground }]} onPress={async () => {
            voice.stop();
            // Save dirty page — handleEditorSave will regenerate thumbnail as part of save
            const page1 = pages.find(p => p.pageNumber === 1);
            if (page1) {
              const ref = pageCardRefs.current.get(page1.id);
              // Clear selection so the selection border doesn't appear in the thumbnail
              ref?.current?.clearEmojiSelection();
              // Wait one frame for the deselection to render before capturing
              await new Promise(resolve => requestAnimationFrame(resolve));
              const saved = await ref?.current?.saveIfDirty();
              // Only generate thumbnail here if there was nothing dirty to save
              // (saveIfDirty → handleEditorSave already handles it when dirty)
              if (!saved) {
                await generateThumbnailFromLiveCard(page1.id);
              }
            }
            onBack();
          }}>
            <MyIcon info={{ type: "Ionicons", name: "home-outline", size: 28, color: colors.primary }} />
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.editButton, { backgroundColor: colors.primary }]}
            onPress={handleToggleEditMode}
            testID="album-edit-btn"
          >
            <Text allowFontScaling={false} style={[styles.editButtonText, { color: colors.cardBackground }]}>{isEditMode ? t('album.done') : t('album.edit')}</Text>
          </TouchableOpacity>
        </View>

        {/* Center: Album title */}
        <View style={styles.headerCenter}>
          <Text allowFontScaling={false} style={[styles.title, { color: colors.primary }]} numberOfLines={1}>
            {album.name}
          </Text>
        </View>

        {/* End side (Right in LTR, Left in RTL): speech controls in view mode,
            otherwise a spacer that keeps the title centred. */}
        <View style={styles.headerRight}>
          {!isEditMode && !editingPage && pages.length > 0 && (
            <>
              {pageSpeakable && (
                <TouchableOpacity
                  style={[styles.headerSpeakButton, { backgroundColor: colors.primary }]}
                  onPress={() => {
                    const ref = pageCardRefs.current.get(pages[currentPageIndex]?.id ?? '');
                    ref?.current?.playOrSpeak();
                  }}
                  accessibilityLabel={t('voice.speak')}
                >
                  <MyIcon info={{ type: 'Ionicons', name: 'volume-high', size: 20, color: '#FFF' }} />
                </TouchableOpacity>
              )}
              {/* Auto-speak: a switch, not a button, so it reads as a setting
                  rather than a second play control. */}
              <View style={[styles.autoSpeakCard, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
                <View style={styles.autoSpeakIcon}>
                  <MyIcon info={{
                    type: 'Ionicons',
                    name: voice.autoSpeak ? 'volume-high' : 'volume-mute',
                    size: 18,
                    color: voice.autoSpeak ? colors.primary : '#999',
                  }} />
                </View>
                <Switch
                  value={voice.autoSpeak}
                  onValueChange={voice.setAutoSpeak}
                  trackColor={{ false: '#D1D1D6', true: colors.primary }}
                  thumbColor="#FFF"
                  ios_backgroundColor="#D1D1D6"
                  style={[styles.autoSpeakSwitch, { alignSelf: 'center' }]}
                  accessibilityLabel={t('voice.autoSpeak')}
                />
              </View>
            </>
          )}
        </View>
      </View>

      {/* View-mode emoji controls — sits in gap between header and page */}
      {!isEditMode && !editingPage && pages.length > 0 && (
        <View style={styles.viewModeControls}>
          <TouchableOpacity
            testID="view-emoji-btn"
            style={styles.viewModeButton}
            onPress={() => {
              const ref = pageCardRefs.current.get(pages[currentPageIndex]?.id ?? '');
              ref?.current?.openEmojiKeyboard();
            }}
          >
            <Text allowFontScaling={false} style={styles.viewModeButtonText}>😊</Text>
          </TouchableOpacity>
          {(viewModeDirty || viewModeCanRedo) && (
            <>
              <TouchableOpacity
                testID="view-undo-btn"
                style={[styles.viewModeButton, !viewModeCanUndo && styles.viewModeButtonDisabled]}
                onPress={() => {
                  const ref = pageCardRefs.current.get(pages[currentPageIndex]?.id ?? '');
                  ref?.current?.undo();
                }}
                disabled={!viewModeCanUndo}
              >
                <MyIcon info={{ name: 'undo', size: 24, color: viewModeCanUndo ? '#007AFF' : '#ccc', type: 'MI' }} />
              </TouchableOpacity>
              <TouchableOpacity
                testID="view-redo-btn"
                style={[styles.viewModeButton, !viewModeCanRedo && styles.viewModeButtonDisabled]}
                onPress={() => {
                  const ref = pageCardRefs.current.get(pages[currentPageIndex]?.id ?? '');
                  ref?.current?.redo();
                }}
                disabled={!viewModeCanRedo}
              >
                <MyIcon info={{ name: 'redo', size: 24, color: viewModeCanRedo ? '#007AFF' : '#ccc', type: 'MI' }} />
              </TouchableOpacity>
            </>
          )}
          {emojiSelected && (
            <TouchableOpacity
              testID="view-delete-emoji-btn"
              style={styles.viewModeButton}
              onPress={() => {
                const ref = pageCardRefs.current.get(pages[currentPageIndex]?.id ?? '');
                ref?.current?.deleteSelectedEmoji();
              }}
            >
              <MyIcon info={{ name: 'delete', size: 24, color: '#FF3B30', type: 'MI' }} />
            </TouchableOpacity>
          )}
        </View>
      )}

      {isLoading ? (
        <View style={styles.loadingContainer}>
          <Text allowFontScaling={false} style={[styles.loadingText, { color: colors.textSecondary }]}>{t('home.loading')}</Text>
        </View>
      ) : pages.length > 0 ? (
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
          <Carousel
            ref={carouselRef}
            loop={false}
            vertical={false}
            style={{ width: screenDimensions.width }}

            mode="parallax"
            modeConfig={{
              parallaxScrollingScale: .85,
              parallaxScrollingOffset: 110,
              parallaxAdjacentItemScale: .85
            }}
            width={screenDimensions.width} // Item width (screen - horizontal padding)
            height={screenDimensions.height - HEADER_HEIGHT}
            data={isRTL ? [...pages].reverse() : pages}

            renderItem={({ item, index }) => {
              const actualPageIndex = fromCarouselIndex(index);
              console.log('[AlbumScreen] Rendering carousel item:', index, 'actual page:', actualPageIndex, item.id);
              return (
                <TouchableOpacity
                  activeOpacity={0.9}
                  disabled={emojiSelected}
                  onPress={() => {
                    console.log('[AlbumScreen] Clicked on carousel index:', index, 'actual page:', actualPageIndex, 'current:', currentPageIndex);
                    // If clicking on a non-current page, slide to it
                    if (actualPageIndex !== currentPageIndex) {
                      console.log('[AlbumScreen] Scrolling to carousel index:', index);
                      carouselRef.current?.scrollTo({ index, animated: true });
                    } else {
                      // If clicking on current page, use normal press handler
                      console.log('[AlbumScreen] Opening current page in editor');
                      handlePagePress(item);
                    }
                  }}
                  style={{ flex: 1, width: '100%', justifyContent: 'center', alignItems: 'center' }}
                >
                  <PageCard
                    ref={getPageCardRef(item.id)}
                    page={item}
                    albumId={album.id}
                    isEditMode={isEditMode}
                    onPress={() => { }} // Disable PageCard's own press handler
                    onEdit={handleEditPage}
                    autoPlayAudio={currentPageIndex === actualPageIndex}
                    onSavePage={(updatedPage) => handleEditorSave(updatedPage, false)}
                    onDirtyChange={(dirty, canUndo, canRedo) => {
                      setViewModeDirty(dirty);
                      setViewModeCanUndo(canUndo);
                      setViewModeCanRedo(canRedo);
                    }}
                    onEmojiSelected={setEmojiSelected}
                    onSpeakableChange={setPageSpeakable}
                    zoomable
                    onZoomChange={(zoomed) => {
                      // Every mounted card reports; only the active one can be zoomed
                      if (actualPageIndex === currentPageIndex) setPageZoomed(zoomed);
                    }}
                  />
                </TouchableOpacity>
              );
            }}
            enabled={!isEditMode && !emojiSelected && !pageZoomed}
            // A second finger means a pinch, so stop the page swipe
            onConfigurePanGesture={(panGesture) => { panGesture.maxPointers(1); }}
            onSnapToItem={(index) => {
              const actualPageIndex = fromCarouselIndex(index);
              console.log('[AlbumScreen] Snapped to carousel index:', index, 'actual page:', actualPageIndex);
              // Save and clear selection on outgoing page
              const outgoingRef = pageCardRefs.current.get(pages[currentPageIndex]?.id ?? '');
              outgoingRef?.current?.saveIfDirty();
              outgoingRef?.current?.clearEmojiSelection();
              outgoingRef?.current?.stopSpeaking();
              setCurrentPageIndex(actualPageIndex);
              // Reset view-mode dirty state for new page
              setPageSpeakable(false);
              setViewModeDirty(false);
              setViewModeCanUndo(false);
              setViewModeCanRedo(false);
              setEmojiSelected(false);
              setPageZoomed(false);
            }}
            defaultIndex={pages.length > 0 ? Math.min(toCarouselIndex(currentPageIndex), pages.length - 1) : 0}
            windowSize={3}
          />

          {/* Navigation buttons */}
          {pages.length > 1 && (
            <>
              {/* Previous button - Start side (Left in LTR, Right in RTL) */}
              {currentPageIndex > 0 && (
                <TouchableOpacity
                  style={[
                    styles.navButton,
                    styles.navButtonPrev,
                    isRTL ? { right: 20 } : { left: 20 },
                    { backgroundColor: colors.primary }
                  ]}
                  onPress={() => {
                    const newIndex = currentPageIndex - 1;
                    carouselRef.current?.scrollTo({ index: toCarouselIndex(newIndex), animated: true });
                  }}
                >
                  <MyIcon info={{
                    type: "Ionicons",
                    name: isRTL ? "chevron-forward" : "chevron-back",
                    size: 36,
                    color: colors.cardBackground
                  }} />
                </TouchableOpacity>
              )}

              {/* First page button - below prev button */}
              {pages.length > 2 && currentPageIndex > 0 && (
                <TouchableOpacity
                  style={[
                    styles.navButton,
                    isRTL ? { right: 20 } : { left: 20 },
                    { backgroundColor: colors.primary, top: '50%', marginTop: 40 }
                  ]}
                  onPress={() => {
                    carouselRef.current?.scrollTo({ index: toCarouselIndex(0), animated: true });
                  }}
                >
                  <MyIcon info={{
                    type: "Ionicons",
                    name: isRTL ? "play-skip-forward" : "play-skip-back",
                    size: 28,
                    color: colors.cardBackground
                  }} />
                </TouchableOpacity>
              )}

              {/* Next button - End side (Right in LTR, Left in RTL) */}
              <TouchableOpacity
                style={[
                  styles.navButton,
                  styles.navButtonNext,
                  isRTL ? { left: 20 } : { right: 20 },
                  { backgroundColor: colors.primary },
                  currentPageIndex === pages.length - 1 && styles.navButtonDisabled
                ]}
                onPress={() => {
                  if (currentPageIndex < pages.length - 1) {
                    const newIndex = currentPageIndex + 1;
                    carouselRef.current?.scrollTo({ index: toCarouselIndex(newIndex), animated: true });
                  }
                }}
                disabled={currentPageIndex === pages.length - 1}
              >
                <MyIcon info={{
                  type: "Ionicons",
                  name: isRTL ? "chevron-back" : "chevron-forward",
                  size: 36,
                  color: colors.cardBackground,
                }} style={{ opacity: currentPageIndex === pages.length - 1 ? 0.3 : 1 }} />
              </TouchableOpacity>

              {/* Last page button - below next button */}
              {pages.length > 2 && currentPageIndex < pages.length - 1 && (
                <TouchableOpacity
                  style={[
                    styles.navButton,
                    isRTL ? { left: 20 } : { right: 20 },
                    { backgroundColor: colors.primary, top: '50%', marginTop: 40 }
                  ]}
                  onPress={() => {
                    carouselRef.current?.scrollTo({ index: toCarouselIndex(pages.length - 1), animated: true });
                  }}
                >
                  <MyIcon info={{
                    type: "Ionicons",
                    name: isRTL ? "play-skip-back" : "play-skip-forward",
                    size: 28,
                    color: colors.cardBackground
                  }} />
                </TouchableOpacity>
              )}
            </>
          )}
        </View>
      ) : (
        <View style={styles.loadingContainer}>
          <Text allowFontScaling={false} style={[styles.loadingText, { color: colors.textSecondary }]}>{t('album.noPages')}</Text>
        </View>
      )}

      {/* Off-screen PageCard for thumbnail generation */}
      {capturingThumbnail && thumbnailPage && (
        <View style={{ position: 'absolute', left: -10000, top: -10000 }}>
          <PageCard
            ref={thumbnailCardRef}
            page={thumbnailPage}
            albumId={album.id}
            isEditMode={false}
            onPress={() => { }}
            autoPlayAudio={false}
          />
        </View>
      )}

      {/* Loading overlays for page operations */}
      {isDeletingPage && (
        <View style={styles.loadingOverlay}>
          <View style={[styles.overlayContent, {
            backgroundColor: colors.cardBackground,
            shadowColor: colors.primary,
          }]}>
            <ActivityIndicator size="large" color={colors.primary} />
            <Text allowFontScaling={false} style={[styles.overlayText, { color: colors.textPrimary }]}>{t('album.deletingPage')}</Text>
          </View>
        </View>
      )}

      {isCreatingPage && (
        <View style={styles.loadingOverlay}>
          <View style={[styles.overlayContent, {
            backgroundColor: colors.cardBackground,
            shadowColor: colors.primary,
          }]}>
            <ActivityIndicator size="large" color={colors.primary} />
            <Text allowFontScaling={false} style={[styles.overlayText, { color: colors.textPrimary }]}>{t('album.creatingPage')}</Text>
          </View>
        </View>
      )}

    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    height: HEADER_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 0,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flex: 1,
  },
  headerCenter: {
    flex: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerRight: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: spacing.sm,
  },
  headerSpeakButton: {
    width: 44,
    height: 44,
    borderRadius: borderRadius.round,
    justifyContent: 'center',
    alignItems: 'center',
  },
  backButton: {
    width: 44,
    height: 44,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: borderRadius.round,
  },
  editButton: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: borderRadius.round,
    justifyContent: 'center',
    alignItems: 'center',
  },
  editButtonText: {
    fontSize: 16,
    fontWeight: '700',
  },
  title: {
    fontSize: 24,
    fontWeight: '700',
    textAlign: 'center',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    fontSize: 18,
  },
  pageContainer: {
    backgroundColor: "green",
    height: "100%",
    justifyContent: 'center',
    alignItems: 'center',
  },
  listContent: {
    paddingVertical: spacing.md,
  },
  loadingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 9999,
  },
  overlayContent: {
    borderRadius: borderRadius.large,
    padding: spacing.xxl,
    alignItems: 'center',
    minWidth: 200,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 12,
    elevation: 8,
  },
  overlayText: {
    fontSize: 18,
    marginTop: spacing.md,
    fontWeight: '600',
  },
  navButton: {
    position: 'absolute',
    top: '50%',
    marginTop: -30,
    width: 60,
    height: 60,
    borderRadius: 30,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 1000,
    boxShadow: '0px 4px 8px rgba(0, 0, 0, 0.3)',
  },
  navButtonPrev: {},
  navButtonNext: {},
  navButtonDisabled: {
    opacity: 0.4,
  },
  viewModeControls: {
    position: 'absolute',
    top: HEADER_HEIGHT + 8,
    left: 16,
    flexDirection: 'row',
    // Without this the row defaults to align-items: stretch, which leaves the
    // auto-speak card sitting higher than the fixed-height round buttons.
    alignItems: 'center',
    gap: 8,
    zIndex: 1100,
  },
  viewModeButton: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
    boxShadow: '0px 2px 4px rgba(0, 0, 0, 0.2)',
  },
  viewModeButtonDisabled: {
    opacity: 0.35,
  },
  // Sits in the header beside the title; height matches the home button.
  autoSpeakCard: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    borderRadius: 22,
    borderWidth: 1,
  },
  // Fixed box so the glyph's own metrics cannot shift it against the switch.
  autoSpeakIcon: {
    width: 24,
    height: 24,
    justifyContent: 'center',
    alignItems: 'center',
  },
  autoSpeakSwitch: {
    // No scale transform here: scaling shrinks the switch visually but leaves
    // its original layout box, so the icon beside it centres against a box
    // taller than what is drawn and the two look misaligned.
    marginVertical: 0,
  },
  viewModeButtonText: {
    fontSize: 24,
  },
});
