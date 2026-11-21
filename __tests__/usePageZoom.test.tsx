import 'react-native-gesture-handler/jestSetup';
import React from 'react';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { cancelAnimation, withTiming } from 'react-native-reanimated';
import { usePageZoom } from '../src/hooks/usePageZoom';

// Run the real gesture callbacks with persistent shared values. Native
// recognition/animation frames still need device testing.
jest.mock('react-native-reanimated', () => ({
  useSharedValue: (value: number) => require('react').useRef({ value }).current,
  useAnimatedStyle: (evaluate: () => unknown) => ({ evaluate }),
  cancelAnimation: jest.fn(),
  withTiming: jest.fn(value => value),
}));
jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (callback: (...args: unknown[]) => void, ...args: unknown[]) => callback(...args),
}));

type Options = Parameters<typeof usePageZoom>[0];
let current: ReturnType<typeof usePageZoom>;
let renderer: ReactTestRenderer;
const onZoomChange = jest.fn();
const options: Options = { enabled: true, width: 400, height: 600, onZoomChange };

function Harness(props: Options) {
  current = usePageZoom(props);
  return null;
}

function gestures() {
  const [pinch, pan, tap] = (current.zoomGesture as any).gestures;
  return { pinch, pan, tap };
}

function transform() {
  const style = (current.zoomStyle as any).evaluate();
  return {
    x: style.transform[0].translateX,
    y: style.transform[1].translateY,
    zoom: style.transform[2].scale,
  };
}

const pinchEvent = (scale: number, focalX = 200, focalY = 300, numberOfPointers = 2) =>
  ({ scale, focalX, focalY, numberOfPointers });
const panEvent = (translationX: number, translationY = 0, numberOfPointers = 1) =>
  ({ translationX, translationY, numberOfPointers });

function zoomToTwo() {
  const { pinch } = gestures();
  act(() => {
    pinch.handlers.onStart(pinchEvent(1));
    pinch.handlers.onUpdate(pinchEvent(2));
    pinch.handlers.onFinalize({}, true);
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  act(() => { renderer = create(<Harness {...options} />); });
});

afterEach(() => { act(() => renderer.unmount()); });

it('anchors the focal point and retains zoom across repeated pinches', () => {
  const { pinch } = gestures();
  act(() => {
    pinch.handlers.onStart(pinchEvent(1, 250, 350));
    pinch.handlers.onUpdate(pinchEvent(2, 250, 350));
    pinch.handlers.onFinalize({}, true);
  });
  expect(transform()).toEqual({ x: -50, y: -50, zoom: 2 });
  expect(current.zoomLevel).toBe(2);
  expect(onZoomChange).toHaveBeenLastCalledWith(true);
  const nextPinch = gestures().pinch;
  act(() => {
    nextPinch.handlers.onStart(pinchEvent(1));
    nextPinch.handlers.onUpdate(pinchEvent(1.5));
    nextPinch.handlers.onFinalize({}, true);
  });
  expect(transform()).toEqual({ x: -75, y: -75, zoom: 3 });
});

it('does not let a drag overwrite a simultaneous pinch', () => {
  zoomToTwo();
  const { pinch, pan } = gestures();
  pan.handlers.onStart(panEvent(0));
  pan.handlers.onUpdate(panEvent(30));
  pinch.handlers.onStart(pinchEvent(1));
  pan.handlers.onUpdate(panEvent(40, 0, 2));
  pinch.handlers.onUpdate(pinchEvent(1.5));
  const pinched = transform();
  pan.handlers.onUpdate(panEvent(100, 0, 2));
  expect(transform()).toEqual(pinched);
  expect(pinched).toEqual({ x: 45, y: 0, zoom: 3 });
});

it('continues with one finger after pinch without replaying old translation', () => {
  const { pinch, pan } = gestures();
  act(() => {
    pinch.handlers.onStart(pinchEvent(1));
    pan.handlers.onStart(panEvent(0, 0, 2));
    pinch.handlers.onUpdate(pinchEvent(2, 230));
    pan.handlers.onUpdate(panEvent(100, 0, 2));
    pinch.handlers.onFinalize({}, true);
  });
  pan.handlers.onUpdate(panEvent(120, 0, 1));
  expect(transform()).toEqual({ x: 30, y: 0, zoom: 2 });
  pan.handlers.onUpdate(panEvent(125, 0, 1));
  expect(transform()).toEqual({ x: 35, y: 0, zoom: 2 });
});

it('ignores focal jumps when a finger is added or lifted', () => {
  const { pinch } = gestures();
  pinch.handlers.onStart(pinchEvent(1));
  pinch.handlers.onUpdate(pinchEvent(2));
  pinch.handlers.onUpdate(pinchEvent(2, 350, 450, 3));
  expect(transform()).toEqual({ x: 0, y: 0, zoom: 2 });
  pinch.handlers.onUpdate(pinchEvent(2, 355, 450, 3));
  expect(transform().x).toBe(5);
  pinch.handlers.onUpdate(pinchEvent(2, 100, 100, 1));
  expect(transform()).toEqual({ x: 5, y: 0, zoom: 2 });
  pinch.handlers.onUpdate(pinchEvent(2, 200, 300, 2));
  expect(transform()).toEqual({ x: 5, y: 0, zoom: 2 });
});

it('clamps during pinch and does not snap on release', () => {
  const { pinch } = gestures();
  pinch.handlers.onStart(pinchEvent(1));
  pinch.handlers.onUpdate(pinchEvent(2, 1000, 1000));
  expect(transform()).toEqual({ x: 200, y: 300, zoom: 2 });
  act(() => pinch.handlers.onFinalize({}, true));
  expect(transform()).toEqual({ x: 200, y: 300, zoom: 2 });
  expect(withTiming).not.toHaveBeenCalled();
});

it('responds immediately when reversing at a zoom limit', () => {
  const { pinch } = gestures();
  pinch.handlers.onStart(pinchEvent(1));
  pinch.handlers.onUpdate(pinchEvent(6));
  expect(transform().zoom).toBe(4);
  pinch.handlers.onUpdate(pinchEvent(5.4));
  expect(transform().zoom).toBeCloseTo(3.6);
  pinch.handlers.onUpdate(pinchEvent(0.1));
  expect(transform()).toEqual({ x: 0, y: 0, zoom: 1 });
  pinch.handlers.onUpdate(pinchEvent(0.12));
  expect(transform().zoom).toBeCloseTo(1.2);
});

it('leaves one-finger swipes to the carousel at 1x', () => {
  const { pan } = gestures();
  const manager = { activate: jest.fn() };
  pan.handlers.onTouchesMove({ numberOfTouches: 1 }, manager);
  expect(manager.activate).not.toHaveBeenCalled();
  pan.handlers.onTouchesMove({ numberOfTouches: 2 }, manager);
  expect(manager.activate).toHaveBeenCalledTimes(1);
  pan.handlers.onStart(panEvent(0, 0, 2));
  pan.handlers.onUpdate(panEvent(50, 50, 2));
  expect(transform()).toEqual({ x: 0, y: 0, zoom: 1 });
  zoomToTwo();
  gestures().pan.handlers.onTouchesMove({ numberOfTouches: 1 }, manager);
  expect(manager.activate).toHaveBeenCalledTimes(2);
});

it('rejects multiple fingers for double-tap reset and limits tap movement', () => {
  zoomToTwo();
  const { tap } = gestures();
  const manager = { fail: jest.fn() };
  expect(tap.config.numberOfTaps).toBe(2);
  expect(tap.config.maxDist).toBe(10);
  tap.handlers.onTouchesDown({ numberOfTouches: 1 }, manager);
  expect(manager.fail).not.toHaveBeenCalled();
  tap.handlers.onTouchesDown({ numberOfTouches: 2 }, manager);
  expect(manager.fail).toHaveBeenCalledTimes(1);
  act(() => tap.handlers.onEnd({}, false));
  expect(transform().zoom).toBe(2);
  expect(withTiming).not.toHaveBeenCalled();
});

it('still resets for a successful double tap and for the zoom badge', () => {
  zoomToTwo();
  act(() => gestures().tap.handlers.onEnd({}, true));
  expect(transform()).toEqual({ x: 0, y: 0, zoom: 1 });
  expect(current.isZoomed).toBe(false);
  zoomToTwo();
  act(() => current.resetZoom(true));
  expect(transform()).toEqual({ x: 0, y: 0, zoom: 1 });
  expect(onZoomChange).toHaveBeenLastCalledWith(false);
});

it('cancels reset animations before a new pinch or drag', () => {
  zoomToTwo();
  act(() => current.resetZoom(true));
  jest.mocked(cancelAnimation).mockClear();
  gestures().pinch.handlers.onStart(pinchEvent(1));
  expect(cancelAnimation).toHaveBeenCalledTimes(3);
  gestures().pan.handlers.onStart(panEvent(0, 0, 2));
  expect(cancelAnimation).toHaveBeenCalledTimes(6);
});

it('retains zoom on cancellation and ignores inactive pinch finalization', () => {
  const { pinch } = gestures();
  act(() => {
    pinch.handlers.onStart(pinchEvent(1));
    pinch.handlers.onUpdate(pinchEvent(2));
    pinch.handlers.onFinalize({}, false);
  });
  expect(current.zoomLevel).toBe(2);
  act(() => current.resetZoom(true));
  act(() => gestures().pinch.handlers.onFinalize({}, false));
  expect(current.zoomLevel).toBe(1);
});

it('resets on leaving the active page or rotating, but not on a normal rerender', () => {
  zoomToTwo();
  act(() => renderer.update(<Harness {...options} />));
  expect(transform().zoom).toBe(2);
  act(() => renderer.update(<Harness {...options} width={600} height={400} />));
  expect(transform().zoom).toBe(1);
  zoomToTwo();
  act(() => renderer.update(<Harness {...options} width={600} height={400} enabled={false} />));
  expect(transform().zoom).toBe(1);
});
