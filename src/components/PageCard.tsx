import React, { useMemo, useState, useRef, forwardRef, useImperativeHandle, useEffect } from 'react';
import {
  Dimensions,
  ImageURISource,
  Modal,
  StyleSheet,
  Text,
  View,
  PixelRatio,
  Pressable,
} from 'react-native';
import { AlbumPage, AlbumPageV2, ElementTypes, HEADER_HEIGHT, SketchText, WordTiming } from '../types/Album';
import { SketchElement, SketchElementAttributes } from './canvas/types';
import { loadPageWithMigration, compileQueueToElements, getId, deriveSpeakItems } from '../utils/pageUtils';
import { useVoice } from '../contexts/VoiceContext';
import { SpeechHandle } from '../services/TextToSpeechService';
import DoQueue from '../utils/DoQueue';
import EmojiPicker, { en } from 'rn-emoji-keyboard';
import type { EmojiType } from 'rn-emoji-keyboard';
import { ViewModeEmojiOverlay } from './ViewModeEmojiOverlay';
import { useLanguage } from '../contexts/LanguageContext';
import { AttachmentService } from '../services/AttachmentService';
import Canvas from './canvas/canvas';
import { AudioElement } from './AudioElement';
import { TilesElement } from './TilesElement';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { captureRef } from 'react-native-view-shot';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { MyIcon } from '../common/icons';

const PAGE_MARGIN = 16;
const PAGE_TITLE_ID = 'page_title_text';
const MAX_ZOOM = 4;
// Pinching out below 1x is allowed mid-gesture for feel, then snaps back to 1x
const MIN_PINCH_ZOOM = 0.8;

// Keep the zoomed page covering its frame: at zoom z the content may move at most
// (size * z - size) / 2 from center in either direction.
function clampPan(value: number, zoom: number, size: number) {
  'worklet';
  const max = Math.max(0, (size * zoom - size) / 2);
  return Math.min(max, Math.max(-max, value));
}

export interface PageCardRef {
  captureScreenshot: () => Promise<string>;
  saveIfDirty: () => Promise<boolean>;
  openEmojiKeyboard: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;
  undo: () => void;
  redo: () => void;
  isDirty: () => boolean;
  deleteSelectedEmoji: () => void;
  clearEmojiSelection: () => void;
  canSpeak: () => boolean;
  playOrSpeak: () => void;
  stopSpeaking: () => void;
}

interface PageCardProps {
  page: AlbumPage;
  albumId: string; // Album ID for path conversion
  isEditMode: boolean;
  onPress: (page: AlbumPage) => void;
  onEdit?: (page: AlbumPage) => void;
  autoPlayAudio?: boolean; // Auto-play audio when card is shown
  highlightedWordIndex?: number; // For video export - externally controlled highlight
  onSavePage?: (updatedPage: AlbumPage, shouldExit?: boolean) => void;
  onDirtyChange?: (dirty: boolean, canUndo: boolean, canRedo: boolean) => void;
  onEmojiSelected?: (selected: boolean) => void;
  onSpeakableChange?: (canSpeak: boolean) => void;
  onZoomChange?: (zoomed: boolean) => void;
  // Pinch-to-zoom in view mode. Only pass from inside the carousel, which
  // provides the GestureHandlerRootView the gesture detector needs.
  zoomable?: boolean;
}

export const PageCard = forwardRef<PageCardRef, PageCardProps>(function PageCard(
  { page, albumId, isEditMode, onPress, onEdit, autoPlayAudio = false, highlightedWordIndex, onSavePage, onDirtyChange, onEmojiSelected, onSpeakableChange, onZoomChange, zoomable = false },
  ref
) {
  const [menuVisible, setMenuVisible] = useState(false);
  const [currentWordIndex, setCurrentWordIndex] = useState(-1);
  const [triggerAudioPlay, setTriggerAudioPlay] = useState(0);
  const [seekToTime, setSeekToTime] = useState<{ time: number; seq: number } | undefined>(undefined);
  const canvasRef = useRef<any>(null);
  const viewShotRef = useRef<View>(null);
  const pageContentRef = useRef<View>(null);
  const insets = useSafeAreaInsets();
  const { language, isRTL } = useLanguage();
  const [showEmojiKeyboard, setShowEmojiKeyboard] = useState(false);
  const [selectedEmojiId, setSelectedEmojiId] = useState<string | null>(null);

  // Local queue seeded from page elements — tracks view-mode mutations
  const viewQueue = useRef<DoQueue>(new DoQueue());
  const [queueVersion, setQueueVersion] = useState(0);
  const baselineLength = useRef(0);
  const isDirty = useRef(false);

  // Seed queue when page prop changes (id OR updatedAt OR element-count)
  useEffect(() => {
    const q = new DoQueue();
    const v2 = loadPageWithMigration(page);
    v2.elements.forEach(qe => q.add(qe));
    baselineLength.current = q.getQueueLength();
    viewQueue.current = q;
    isDirty.current = false;
    setQueueVersion(v => v + 1);
  }, [page.id, (page as AlbumPageV2).updatedAt, (page as AlbumPageV2).elements?.length]);

  useEffect(() => {
    onEmojiSelected?.(selectedEmojiId !== null);
  }, [selectedEmojiId]);

  // Track screen dimensions (updated on rotation)
  const [screenDimensions, setScreenDimensions] = useState(() => {
    const window = Dimensions.get('window');
    return { width: window.width, height: window.height };
  });

  // Listen for dimension changes (device rotation)
  useEffect(() => {
    const subscription = Dimensions.addEventListener('change', ({ window }) => {
      console.log('[PageCard] Dimensions changed:', window);
      setScreenDimensions({ width: window.width, height: window.height });
    });

    return () => {
      subscription?.remove();
    };
  }, []);

  // Expose captureScreenshot + saveIfDirty + emoji controls via ref
  useImperativeHandle(ref, () => ({
    captureScreenshot: async () => {
      if (!pageContentRef.current) {
        throw new Error('ViewShot ref not available');
      }
      const uri = await captureRef(pageContentRef, {
        format: 'jpg',
        quality: 0.6,
      });
      console.log('[PageCard] Captured screenshot:', uri);
      return uri;
    },
    saveIfDirty: async () => {
      console.log('[PageCard] saveIfDirty called, isDirty:', isDirty.current, 'hasOnSavePage:', !!onSavePage);
      if (!isDirty.current || !onSavePage) return false;
      const v2 = loadPageWithMigration(page);
      const updatedPage: AlbumPageV2 = { ...v2, elements: viewQueue.current.getAll(), updatedAt: Date.now() };
      console.log('[PageCard] calling onSavePage with', updatedPage.elements.length, 'elements');
      await onSavePage(updatedPage as AlbumPage);
      isDirty.current = false;
      return true;
    },
    openEmojiKeyboard: () => setShowEmojiKeyboard(true),
    canUndo: () => viewQueue.current.canUndo(baselineLength.current),
    canRedo: () => viewQueue.current.canRedo(),
    undo: () => { viewQueue.current.undo(baselineLength.current); rebuildFromQueue(); },
    redo: () => { viewQueue.current.redo(); rebuildFromQueue(); },
    isDirty: () => isDirty.current,
    deleteSelectedEmoji: () => {
      const id = selectedEmojiId;
      if (!id) return;
      viewQueue.current.pushTextDelete(id);
      isDirty.current = true;
      setSelectedEmojiId(null);
      rebuildFromQueue();
    },
    clearEmojiSelection: () => setSelectedEmojiId(null),
    canSpeak: () => canSpeak,
    playOrSpeak: () => playOrSpeak(),
    stopSpeaking: () => { cancelSpeech(); voice.stop(); },
  }));

  // Save on unmount if dirty
  useEffect(() => {
    return () => {
      if (isDirty.current && onSavePage) {
        const v2 = loadPageWithMigration(page);
        const updatedPage: AlbumPageV2 = { ...v2, elements: viewQueue.current.getAll(), updatedAt: Date.now() };
        onSavePage(updatedPage as AlbumPage);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Hardcoded audio ID
  const PAGE_AUDIO_ID = 'page_audio';

  // Load page with migration and convert to V2 format
  const v2Page = useMemo(() => loadPageWithMigration(page), [page]);

  // Calculate display dimensions - recalculate on screen dimension changes
  // Using SAME logic as PageEditorScreen for consistency
  const { displayWidth, displayHeight, scale } = useMemo(() => {
    // Calculate available space (no toolbar in view mode, but account for carousel margins)
    const availableWidth = screenDimensions.width;
    // Match carousel height calculation: screenDimensions.height - insets.top - 60
    const availableHeight = screenDimensions.height - HEADER_HEIGHT;

    // Get original page dimensions (screen dimensions when page was created)
    const originalWidth = (v2Page as AlbumPageV2).canvasWidth || screenDimensions.width;
    const originalHeight = (v2Page as AlbumPageV2).canvasHeight || screenDimensions.height;

    // Calculate ratio (scale) to fit page dimensions into available space
    const ratioX = availableWidth / originalWidth;
    const ratioY = availableHeight / originalHeight;
    const scale = Math.min(ratioX, ratioY, 1); // Don't scale up, only down

    // Calculate actual canvas size (scaled dimensions) - round to nearest pixel
    const displayWidth = PixelRatio.roundToNearestPixel(originalWidth * scale);
    const displayHeight = PixelRatio.roundToNearestPixel(originalHeight * scale);

    console.log('[PageCard] Display calculations:', {
      screenWidth: screenDimensions.width,
      screenHeight: screenDimensions.height,
      availableWidth,
      availableHeight,
      originalWidth,
      originalHeight,
      scaleX: ratioX,
      scaleY: ratioY,
      finalScale: scale,
      displayWidth,
      displayHeight,
    });

    return { displayWidth, displayHeight, scale, originalWidth, originalHeight };
  }, [screenDimensions, insets, v2Page]);

  // Compile queue elements into final arrays using shared utility
  // Also convert relative paths to absolute URIs
  // Re-runs on queueVersion bump (view-mode mutations) or albumId change
  const { paths, texts, images, audios, tiles, backgroundPattern } = useMemo(() => {
    const elements = viewQueue.current.getAll();
    const result = compileQueueToElements(elements);

    // Convert image relative paths to absolute URIs
    const imagesWithUris = result.images.map(img => ({
      ...img,
      imageUri: `file://${AttachmentService.getAbsolutePath(albumId, img.imagePath)}`,
    }));

    console.log('PageCard - compileQueueToElements result:', {
      paths: result.paths.length,
      texts: result.texts.length,
      images: imagesWithUris.length,
      audios: result.audios.length,
      audiosDetail: result.audios.map(a => ({ id: a.id, audioPath: a.audioPath, x: a.x, y: a.y })),
      tiles: result.tiles,
      backgroundPattern: result.backgroundPattern
    });

    return {
      ...result,
      images: imagesWithUris,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queueVersion, albumId]);

  // Extract page-level audio
  const pageAudio = useMemo(() => {
    return audios.find(a => a.id === PAGE_AUDIO_ID);
  }, [audios]);

  const voice = useVoice();
  const speechHandle = useRef<SpeechHandle | null>(null);

  // What this page can say, and how. Tiles and a title are mutually exclusive.
  const titleText = useMemo(() => texts.find(t => t.id === PAGE_TITLE_ID), [texts]);
  const speakItems = useMemo(
    () => deriveSpeakItems(tiles, titleText),
    [tiles, titleText]
  );
  const hasAudio = !!pageAudio?.audioPath;
  const canSpeak = hasAudio || speakItems !== null;

  // TextElement highlights the title word-by-word only when it is given
  // wordTimings; with an empty list it highlights the whole title instead.
  // A TTS-read title has no recording and so no real timings, so synthesise
  // one entry per word. Only the array's length matters here — the highlight
  // position comes from currentWordIndex, which the speech sequence drives —
  // so the startTime values are unused placeholders.
  const ttsWordTimings = useMemo(() => {
    if (hasAudio || !titleText || !speakItems) return undefined;
    return speakItems.map((word, i): WordTiming => ({ word, startTime: i }));
  }, [hasAudio, titleText, speakItems]);

  const effectiveWordTimings = pageAudio?.wordTimings ?? ttsWordTimings;

  // The carousel keeps three cards mounted, so every card would report here and
  // the last render would win. autoPlayAudio is already "this card is active",
  // so only the active card reports.
  useEffect(() => {
    if (!autoPlayAudio) return;
    onSpeakableChange?.(canSpeak);
  }, [autoPlayAudio, canSpeak]);

  function cancelSpeech() {
    speechHandle.current?.cancel();
    speechHandle.current = null;
  }

  function speakItemsWithHighlight(items: string[], indexToWordIndex: (i: number) => number) {
    cancelSpeech();
    speechHandle.current = voice.speakSequence(
      items,
      i => setCurrentWordIndex(i < 0 ? -1 : indexToWordIndex(i)),
      () => { speechHandle.current = null; }
    );
  }

  function playOrSpeak() {
    if (hasAudio) {
      setTriggerAudioPlay(n => n + 1);
      return;
    }
    if (!speakItems) return;

    if (tiles && tiles.words.length > 0) {
      // Highlight the tile being spoken. TilesElement highlights a tile when
      // word.originalIndices includes the highlighted index, so the first
      // original index of each tile is what lights it up. Tiles are genuinely
      // separate utterances — a pause between them is correct.
      speakItemsWithHighlight(speakItems, i => tiles.words[i].originalIndices[0]);
    } else {
      // Title: speak it as ONE utterance so it reads as a natural sentence.
      // One utterance per word would insert a pause at every word boundary.
      // The word being spoken comes from the native tts-progress event
      // instead, and its index matches TextElement's own /\s+/ split.
      cancelSpeech();
      speechHandle.current = voice.speakTextWithWordProgress(
        speakItems.join(' '),
        i => setCurrentWordIndex(i),
        () => { speechHandle.current = null; }
      );
    }
  }

  // playOrSpeak is invoked from a setTimeout below; a ref keeps that callback
  // from closing over a stale version of it.
  const playOrSpeakRef = useRef(playOrSpeak);
  useEffect(() => { playOrSpeakRef.current = playOrSpeak; });

  // Stop speaking when the carousel moves away from this card, or on unmount.
  useEffect(() => {
    if (autoPlayAudio) return;
    cancelSpeech();
  }, [autoPlayAudio]);

  useEffect(() => () => cancelSpeech(), []);

  // --- Pinch-to-zoom (view mode, active card only) ---
  // Transforms are applied around the page center: screen = pan + point * zoom.
  const zoom = useSharedValue(1);
  const panX = useSharedValue(0);
  const panY = useSharedValue(0);
  const savedZoom = useSharedValue(1);
  const savedPanX = useSharedValue(0);
  const savedPanY = useSharedValue(0);
  const pinchStartX = useSharedValue(0);
  const pinchStartY = useSharedValue(0);
  const dragBaseX = useSharedValue(0);
  const dragBaseY = useSharedValue(0);
  const pinchActive = useSharedValue(false);
  const twoFingerDragActive = useSharedValue(false);
  // Zoom level at the end of the last gesture; drives the indicator badge
  const [zoomLevel, setZoomLevel] = useState(1);
  const isZoomed = zoomLevel > 1;

  // Emoji dragging in ViewModeEmojiOverlay works in unzoomed coordinates, so
  // zoom is off while an emoji is selected.
  const zoomEnabled = zoomable && !isEditMode && autoPlayAudio && selectedEmojiId === null;

  function resetZoom(animated: boolean) {
    zoom.value = animated ? withTiming(1) : 1;
    panX.value = animated ? withTiming(0) : 0;
    panY.value = animated ? withTiming(0) : 0;
    setZoomLevel(1);
  }

  useEffect(() => {
    onZoomChange?.(isZoomed);
  }, [isZoomed]);

  // Leave zoom when the card stops being the active one, or an emoji gets selected
  useEffect(() => {
    if (!zoomEnabled) resetZoom(false);
  }, [zoomEnabled]);

  // Rotation changes the page size, which invalidates the pan offsets
  useEffect(() => {
    resetZoom(false);
  }, [displayWidth, displayHeight]);

  // Once all fingers are up: snap back to 1x if zoomed out, else keep the page
  // covering its frame.
  function settleZoom() {
    'worklet';
    if (pinchActive.value || twoFingerDragActive.value) return;
    if (zoom.value <= 1) {
      zoom.value = withTiming(1);
      panX.value = withTiming(0);
      panY.value = withTiming(0);
      scheduleOnRN(setZoomLevel, 1);
    } else {
      panX.value = withTiming(clampPan(panX.value, zoom.value, displayWidth));
      panY.value = withTiming(clampPan(panY.value, zoom.value, displayHeight));
      scheduleOnRN(setZoomLevel, zoom.value);
    }
  }

  const pinchGesture = Gesture.Pinch()
    .enabled(zoomEnabled)
    .onStart((e) => {
      pinchActive.value = true;
      savedZoom.value = zoom.value;
      savedPanX.value = panX.value;
      savedPanY.value = panY.value;
      pinchStartX.value = e.focalX - displayWidth / 2;
      pinchStartY.value = e.focalY - displayHeight / 2;
    })
    .onUpdate((e) => {
      const z = Math.min(MAX_ZOOM, Math.max(MIN_PINCH_ZOOM, savedZoom.value * e.scale));
      // The page point that was under the fingers when the pinch began stays
      // under them, so the page zooms around the pinch and follows the fingers.
      const pointX = (pinchStartX.value - savedPanX.value) / savedZoom.value;
      const pointY = (pinchStartY.value - savedPanY.value) / savedZoom.value;
      zoom.value = z;
      panX.value = e.focalX - displayWidth / 2 - pointX * z;
      panY.value = e.focalY - displayHeight / 2 - pointY * z;
    })
    // onEnd only fires for a pinch that actually ran; onFinalize also fires for
    // touches that never became a pinch (e.g. tapping the zoom badge), which must
    // not settle mid-animation.
    .onEnd(() => {
      pinchActive.value = false;
      settleZoom();
    })
    .onFinalize(() => {
      pinchActive.value = false;
    });

  // A pinch only starts once the finger distance changes, so a plain two-finger
  // drag moves the page here. While the pinch is running it moves the page
  // itself, and this gesture just re-bases so it continues smoothly afterwards.
  const twoFingerDragGesture = Gesture.Pan()
    .enabled(zoomEnabled)
    .minPointers(2)
    .onStart((e) => {
      twoFingerDragActive.value = true;
      dragBaseX.value = panX.value - e.translationX;
      dragBaseY.value = panY.value - e.translationY;
    })
    .onUpdate((e) => {
      if (pinchActive.value) {
        dragBaseX.value = panX.value - e.translationX;
        dragBaseY.value = panY.value - e.translationY;
        return;
      }
      panX.value = dragBaseX.value + e.translationX;
      panY.value = dragBaseY.value + e.translationY;
    })
    .onEnd(() => {
      twoFingerDragActive.value = false;
      settleZoom();
    })
    .onFinalize(() => {
      twoFingerDragActive.value = false;
    });

  // One-finger pan moves the zoomed page; the carousel swipe is off while zoomed
  const panGesture = Gesture.Pan()
    .enabled(zoomEnabled && isZoomed)
    .maxPointers(1)
    .onStart(() => {
      savedPanX.value = panX.value;
      savedPanY.value = panY.value;
    })
    .onUpdate((e) => {
      panX.value = clampPan(savedPanX.value + e.translationX, zoom.value, displayWidth);
      panY.value = clampPan(savedPanY.value + e.translationY, zoom.value, displayHeight);
    });

  const doubleTapGesture = Gesture.Tap()
    .enabled(zoomEnabled && isZoomed)
    .numberOfTaps(2)
    .onEnd(() => {
      zoom.value = withTiming(1);
      panX.value = withTiming(0);
      panY.value = withTiming(0);
      scheduleOnRN(setZoomLevel, 1);
    });

  const zoomGesture = Gesture.Simultaneous(pinchGesture, twoFingerDragGesture, panGesture, doubleTapGesture);

  const zoomStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: panX.value },
      { translateY: panY.value },
      { scale: zoom.value },
    ],
  }));

  // View-mode emoji helpers
  const viewModeEmojis = useMemo(
    () => texts.filter(t => t.isEmoji && t.addedInView),
    [texts]
  );

  const canUndo = viewQueue.current.canUndo(baselineLength.current);
  const canRedo = viewQueue.current.canRedo();
  const showUndoRedo = isDirty.current || canRedo;

  function rebuildFromQueue() {
    const newDirty = viewQueue.current.getQueueLength() > baselineLength.current
      || viewQueue.current.canRedo();
    isDirty.current = newDirty;
    onDirtyChange?.(newDirty, viewQueue.current.canUndo(baselineLength.current), viewQueue.current.canRedo());
    setQueueVersion(v => v + 1);
  }

  function handleEmojiPick(emojiObject: EmojiType) {
    const emojiSize = 100;
    const safeScale = scale || 1;
    const newEmoji: SketchText = {
      id: getId('text'),
      text: emojiObject.emoji,
      fontSize: emojiSize,
      color: '#000000',
      rtl: isRTL,
      alignment: isRTL ? 'Right' : 'Left',
      x: (displayWidth / safeScale) / 2 - emojiSize / safeScale / 2,
      y: (displayHeight / safeScale) / 2 - emojiSize / safeScale / 2,
      isEmoji: true,
      addedInView: true,
      width: emojiSize * 1.2,
      height: emojiSize * 1.2,
    };
    viewQueue.current.pushText(newEmoji);
    isDirty.current = true;
    setSelectedEmojiId(newEmoji.id);
    setShowEmojiKeyboard(false);
    rebuildFromQueue();
  }

  function handleEmojiMoveEnd(id: string, x: number, y: number) {
    const elem = texts.find(t => t.id === id);
    if (!elem) return;
    viewQueue.current.pushText({ ...elem, x, y });
    isDirty.current = true;
    rebuildFromQueue();
  }

  function handleEmojiMoveOutOfBounds(id: string) {
    viewQueue.current.pushTextDelete(id);
    isDirty.current = true;
    setSelectedEmojiId(null);
    rebuildFromQueue();
  }

  function handleEmojiPinchRotateEnd(id: string, fontSize: number, rotation: number) {
    const elem = texts.find(t => t.id === id);
    if (!elem) return;
    viewQueue.current.pushText({ ...elem, fontSize, rotation, width: fontSize * 1.2, height: fontSize * 1.2 });
    isDirty.current = true;
    rebuildFromQueue();
  }

  function handleUndo() {
    viewQueue.current.undo(baselineLength.current);
    rebuildFromQueue();
  }

  function handleRedo() {
    viewQueue.current.redo();
    rebuildFromQueue();
  }

  // No longer using audio elements on canvas
  const audioElements: SketchElement[] = [];

  // Speak page content 1.5s after this card becomes active, if the global
  // auto-speak switch is on. Governs recorded audio and TTS alike.
  useEffect(() => {
    if (!autoPlayAudio) return;
    if (!voice.autoSpeak) return;
    if (!canSpeak) return;
    const handle = setTimeout(() => {
      console.log('[PageCard] Auto-speak firing after 1.5s delay');
      playOrSpeakRef.current();
    }, 1500);
    return () => clearTimeout(handle);
  }, [autoPlayAudio, canSpeak, voice.autoSpeak]);

  function handleTilePress(originalIndices: number[]) {
    if (hasAudio) {
      const timings = pageAudio!.wordTimings;
      let startTime = 0;
      let stopAt: number | undefined = undefined;
      if (timings && timings.length > 0) {
        const matchedIndices = originalIndices.filter(i => i < timings.length);
        if (matchedIndices.length > 0) {
          const maxIndex = Math.max(...matchedIndices);
          startTime = timings[Math.min(...matchedIndices)].startTime;
          // stopAt = next word's startTime after the tile's last word
          if (maxIndex + 1 < timings.length) {
            stopAt = timings[maxIndex + 1].startTime;
          }
        }
      }
      setSeekToTime(prev => ({ time: startTime, stopAt, seq: (prev?.seq ?? 0) + 1 }));
      return;
    }

    // No recording — read just this tile, highlighting it while it speaks.
    if (!tiles) return;
    const tileIdx = tiles.words.findIndex(w =>
      w.originalIndices.some(i => originalIndices.includes(i))
    );
    if (tileIdx < 0) return;
    speakItemsWithHighlight(
      [tiles.words[tileIdx].text],
      () => tiles.words[tileIdx].originalIndices[0]
    );
  }

  // Long-press first tile = replay everything (recording or TTS)
  function handleTileLongPress(tileIndex: number) {
    if (!canSpeak) return;
    if (tileIndex !== 0) return;
    console.log('[PageCard] Long-press first tile, replaying');
    playOrSpeak();
  }

  // Render callback for custom elements
  const handleRenderElements = (elem: SketchElement) => {
    if (elem.type === 'tiles') {
      const tilesElem = elem as any; // Cast to tiles type
      return (
        <TilesElement
          tiles={tilesElem}
          canvasWidth={displayWidth}
          canvasHeight={displayHeight}
          ratio={scale}
          editMode={false}
          highlightedWordIndex={highlightedWordIndex !== undefined ? highlightedWordIndex : (currentWordIndex !== null ? currentWordIndex : undefined)}
          albumId={albumId}
          onTilePressViewMode={canSpeak ? handleTilePress : undefined}
          onTileLongPressViewMode={canSpeak ? handleTileLongPress : undefined}
        />
      );
    }
    return null;
  };

  const backgroundImage: ImageURISource | undefined = page.backgroundPath
    ? { uri: `file://${page.backgroundPath}` }
    : undefined;


  const pageContent = (
      <View
        // Clip to the page frame, so zoomed content never covers the margin around
        // the page (also while a pinch is still in progress)
        style={[styles.pageContent, { width: displayWidth, height: displayHeight }, zoomable && { overflow: 'hidden' }]}
        pointerEvents={isEditMode ? "auto" : (viewModeEmojis.length > 0 ? "auto" : "box-none")}
        ref={pageContentRef}
        collapsable={false}
      >
        <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, zoomStyle]}>
        <View
          pointerEvents="box-none"
          style={[styles.canvas]}
          ref={viewShotRef}
          collapsable={false}
        >
          <Canvas
            ref={canvasRef}
            style={{ width: displayWidth, height: displayHeight }}
            offset={{ x: 0, y: 0 }}
            canvasWidth={displayWidth}
            canvasHeight={displayHeight}
            ratio={scale}
            canvasTop={0}
            zoom={1}
            onZoom={() => { }}
            onMoveCanvas={() => { }}
            sideMargin={0}

            // Element arrays
            paths={paths}
            texts={isEditMode ? texts : texts.filter(t => !t.addedInView)}
            images={images}
            lines={[]}
            tables={[]}
            elements={tiles ? [{ ...tiles, type: 'tiles', x: 0, y: tiles.y }] : []}
            renderElements={handleRenderElements}

            currentEdited={{}} // No editing in card view
            onTextChanged={() => { }}
            onSketchStart={() => { }}
            onSketchStep={() => { }}
            onSketchEnd={() => { }}
            sketchColor="#333"
            sketchStrokeWidth={3}
            onCanvasClick={(p, elem) => {
              // Tap on title text reads the page (recording or TTS)
              if (canSpeak && (elem as any)?.id === PAGE_TITLE_ID) {
                playOrSpeak();
              }
            }}
            onMoveElement={() => { }}
            onMoveEnd={() => { }}
            onDeleteElement={() => { }}

            // Background
            imageSource={backgroundImage}
            background={page.backgroundPath ? 0 : undefined}
            backgroundPattern={backgroundPattern}
            albumId={albumId}

            currentElementType={ElementTypes.Sketch}

            // Word highlighting for audio playback
            currentWordIndex={currentWordIndex}
            wordTimings={effectiveWordTimings}

            // View mode - no editing/moving UI
            isViewMode={true}
          />
        </View>
        </Animated.View>

        {/* Page Audio - hidden off-screen, plays on autoPlay or external trigger */}
        {pageAudio?.audioPath && (
          <View style={{ position: 'absolute', left: -10000, top: -10000, width: 1, height: 1 }}>
            <AudioElement
              audioFile={pageAudio.audioPath}
              albumId={albumId}
              editMode={false}
              autoPlay={false}
              triggerPlay={triggerAudioPlay}
              seekToTime={seekToTime}
              width={1}
              height={1}
              wordTimings={pageAudio.wordTimings}
              onWordChange={setCurrentWordIndex}
            />
          </View>
        )}


        <View style={styles.pageNumber}>
          <Text allowFontScaling={false} style={styles.pageNumberText}>{page.pageNumber}</Text>
        </View>

        {/* Zoom indicator - tap to zoom back out */}
        {isZoomed && (
          <Pressable style={styles.zoomBadge} onPress={() => resetZoom(true)} hitSlop={8}>
            <MyIcon info={{ type: 'MDI', name: 'magnify-minus-outline', size: 30, color: '#fff' }} />
            <Text allowFontScaling={false} style={styles.zoomBadgeText}>{`${zoomLevel.toFixed(1)}×`}</Text>
          </Pressable>
        )}

        {/* Overlay for view-mode emojis */}
        {!isEditMode && viewModeEmojis.length > 0 && (
          <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, zoomStyle]}>
          <ViewModeEmojiOverlay
            emojis={viewModeEmojis}
            selectedId={selectedEmojiId}
            ratio={scale}
            displayWidth={displayWidth}
            displayHeight={displayHeight}
            onSelect={(id) => setSelectedEmojiId(id)}
            onMoveEnd={handleEmojiMoveEnd}
            onMoveOutOfBounds={handleEmojiMoveOutOfBounds}
            onPinchRotateEnd={handleEmojiPinchRotateEnd}
          />
          </Animated.View>
        )}

        {/* Emoji keyboard */}
        {!isEditMode && (
          <View style={{ direction: 'ltr' }}>
            <EmojiPicker
              onEmojiSelected={handleEmojiPick}
              open={showEmojiKeyboard}
              onClose={() => setShowEmojiKeyboard(false)}
              allowMultipleSelections={false}
              emojiSize={48}
              defaultHeight="50%"
              enableSearchBar={true}
              translation={en}
            />
          </View>
        )}


      </View>
  );

  return (
    <View style={styles.container} pointerEvents={isEditMode ? "auto" : "box-none"}>
      {zoomable ? <GestureDetector gesture={zoomGesture}>{pageContent}</GestureDetector> : pageContent}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 8 ,
    boxShadow: '5px 5px 5px 0px rgba(0, 0, 0, 0.3)',
  },
  pageContent: {
    margin: 0,
    padding: 0,
  },
  canvas: {
    width: '100%',
    height: '100%',
  },
  pageAudioContainer: {
    position: 'absolute',
    zIndex: 999,
  },
  menuButton: {
    position: 'absolute',
    top: 8,
    right: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.9)',
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 4,
    zIndex: 1000,
  },
  menuDots: {
    fontSize: 12,
    color: '#666',
    letterSpacing: -1,
  },
  editButton: {
    position: 'absolute',
    top: 8,
    right: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.9)',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 4,
    zIndex: 1000,
  },
  editButtonText: {
    fontSize: 18,
    color: '#007AFF',
  },
  pageNumber: {
    position: 'absolute',
    bottom: 8,
    right: 8,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 4,
    zIndex: 1000,
  },
  zoomBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    borderRadius: 24,
    paddingHorizontal: 16,
    paddingVertical: 8,
    zIndex: 1000,
  },
  zoomBadgeText: {
    fontSize: 20,
    fontWeight: '600',
    color: '#fff',
  },
  pageNumberText: {
    fontSize: 12,
    color: '#fff',
    fontWeight: '600',
  },
  menuOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.4)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  menuContainer: {
    backgroundColor: '#fff',
    borderRadius: 14,
    width: 280,
    overflow: 'hidden',
  },
  menuTitle: {
    fontSize: 13,
    color: '#888',
    textAlign: 'center',
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#e0e0e0',
  },
  menuItem: {
    paddingVertical: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#e0e0e0',
  },
  menuItemText: {
    fontSize: 18,
    color: '#007AFF',
    textAlign: 'center',
  },
  menuItemDestructive: {},
  menuItemTextDestructive: {
    fontSize: 18,
    color: '#FF3B30',
    textAlign: 'center',
  },
  menuItemCancel: {
    borderBottomWidth: 0,
    backgroundColor: '#f8f8f8',
  },
  menuItemTextCancel: {
    fontSize: 18,
    color: '#007AFF',
    textAlign: 'center',
    fontWeight: '600',
  },
  viewModeControls: {
    position: 'absolute',
    top: 8,
    left: 8,
    flexDirection: 'row',
    gap: 6,
    zIndex: 1001,
  },
  viewModeButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.85)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  viewModeButtonDisabled: {
    opacity: 0.35,
  },
  viewModeButtonText: {
    fontSize: 18,
  },
});
