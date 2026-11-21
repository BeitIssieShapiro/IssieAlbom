import { useCallback, useEffect, useState } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import { cancelAnimation, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

const MAX_ZOOM = 4;

function clampPan(value: number, zoom: number, size: number) {
  'worklet';
  const max = Math.max(0, (size * zoom - size) / 2);
  return Math.min(max, Math.max(-max, value));
}

interface PageZoomOptions {
  enabled: boolean;
  width: number;
  height: number;
  onZoomChange?: (zoomed: boolean) => void;
}

export function usePageZoom({ enabled, width, height, onZoomChange }: PageZoomOptions) {
  const zoom = useSharedValue(1);
  const panX = useSharedValue(0);
  const panY = useSharedValue(0);
  const pinchActive = useSharedValue(false);
  const lastScale = useSharedValue(1);
  const lastFocalX = useSharedValue(0);
  const lastFocalY = useSharedValue(0);
  const pinchPointers = useSharedValue(0);
  const lastTranslationX = useSharedValue(0);
  const lastTranslationY = useSharedValue(0);
  const panPointers = useSharedValue(0);
  const rebasePan = useSharedValue(false);
  const [zoomLevel, setZoomLevel] = useState(1);
  const isZoomed = zoomLevel > 1;

  const resetZoom = useCallback((animated: boolean) => {
    zoom.value = animated ? withTiming(1) : 1;
    panX.value = animated ? withTiming(0) : 0;
    panY.value = animated ? withTiming(0) : 0;
    setZoomLevel(1);
  }, [zoom, panX, panY]);

  useEffect(() => {
    onZoomChange?.(isZoomed);
  }, [isZoomed, onZoomChange]);

  useEffect(() => {
    if (!enabled) resetZoom(false);
  }, [enabled, resetZoom]);

  // A new page size (rotation) invalidates the offsets.
  useEffect(() => {
    resetZoom(false);
  }, [width, height, resetZoom]);

  function stopAnimation() {
    'worklet';
    cancelAnimation(zoom);
    cancelAnimation(panX);
    cancelAnimation(panY);
  }

  const pinchGesture = Gesture.Pinch()
    .enabled(enabled)
    .onStart(e => {
      stopAnimation();
      pinchActive.value = true;
      lastScale.value = e.scale;
      lastFocalX.value = e.focalX - width / 2;
      lastFocalY.value = e.focalY - height / 2;
      pinchPointers.value = e.numberOfPointers;
    })
    .onUpdate(e => {
      // Lifting/adding a finger changes the centroid without moving the page.
      if (e.numberOfPointers < 2) {
        pinchPointers.value = e.numberOfPointers;
        return;
      }
      const focalX = e.focalX - width / 2;
      const focalY = e.focalY - height / 2;
      if (e.numberOfPointers === pinchPointers.value) {
        const nextZoom = Math.min(MAX_ZOOM, Math.max(1, zoom.value * e.scale / lastScale.value));
        const ratio = nextZoom / zoom.value;
        // Keep the point under the fingers fixed, with bounds enforced during
        // the gesture so releasing it needs no corrective snap/animation.
        panX.value = clampPan(focalX - (lastFocalX.value - panX.value) * ratio, nextZoom, width);
        panY.value = clampPan(focalY - (lastFocalY.value - panY.value) * ratio, nextZoom, height);
        zoom.value = nextZoom;
      }
      lastScale.value = e.scale;
      lastFocalX.value = focalX;
      lastFocalY.value = focalY;
      pinchPointers.value = e.numberOfPointers;
    })
    .onFinalize(() => {
      if (!pinchActive.value) return;
      pinchActive.value = false;
      rebasePan.value = true;
      scheduleOnRN(setZoomLevel, zoom.value);
    });

  // One pan recognizer survives transitions between one and multiple fingers.
  // At 1x, leave one-finger swipes to the carousel. Read the live UI-thread zoom
  // instead of waiting for the badge's React state to catch up after a pinch.
  const panGesture = Gesture.Pan()
    .enabled(enabled)
    .manualActivation(true)
    .averageTouches(true)
    .onTouchesMove((e, manager) => {
      if (e.numberOfTouches > 1 || zoom.value > 1) manager.activate();
    })
    .onStart(e => {
      stopAnimation();
      lastTranslationX.value = e.translationX;
      lastTranslationY.value = e.translationY;
      panPointers.value = e.numberOfPointers;
      rebasePan.value = false;
    })
    .onUpdate(e => {
      const dx = e.translationX - lastTranslationX.value;
      const dy = e.translationY - lastTranslationY.value;
      if (!pinchActive.value && !rebasePan.value && e.numberOfPointers === panPointers.value) {
        panX.value = clampPan(panX.value + dx, zoom.value, width);
        panY.value = clampPan(panY.value + dy, zoom.value, height);
      }
      // Always consume translation, including while pinch owns the transform.
      lastTranslationX.value = e.translationX;
      lastTranslationY.value = e.translationY;
      panPointers.value = e.numberOfPointers;
      rebasePan.value = false;
    });

  const doubleTapGesture = Gesture.Tap()
    .enabled(enabled && isZoomed)
    .numberOfTaps(2)
    .maxDistance(10)
    .onTouchesDown((e, manager) => {
      // Tap defaults to a MINIMUM of one finger. On iOS the two finger-down
      // events of a quick pinch can otherwise count as the two reset taps.
      if (e.numberOfTouches > 1) manager.fail();
    })
    .onEnd((_e, success) => {
      if (!success) return;
      zoom.value = withTiming(1);
      panX.value = withTiming(0);
      panY.value = withTiming(0);
      scheduleOnRN(setZoomLevel, 1);
    });

  const zoomGesture = Gesture.Simultaneous(pinchGesture, panGesture, doubleTapGesture);
  const zoomStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: panX.value },
      { translateY: panY.value },
      { scale: zoom.value },
    ],
  }));

  return { zoomGesture, zoomStyle, zoomLevel, isZoomed, resetZoom };
}
