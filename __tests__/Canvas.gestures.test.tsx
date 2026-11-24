import React from 'react';
import { PanResponder, PanResponderCallbacks } from 'react-native';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import Canvas from '../src/components/canvas/canvas';
import { MoveIcon } from '../src/components/canvas/canvas-elements';
import { ElementTypes, MoveTypes } from '../src/components/canvas/types';

// Render the actual canvas and exercise its responder callbacks. Only native
// drawing/services are mocked; hit testing and gesture lifecycle code are real.
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { ...require('react-native').Animated, createAnimatedComponent: (c: unknown) => c },
  useSharedValue: (value: unknown) => require('react').useRef({
    value,
    modify(update: (v: unknown) => unknown) { this.value = update(this.value); },
  }).current,
  useAnimatedStyle: (callback: () => unknown) => callback(),
  withTiming: (value: unknown) => value,
}));
jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (fn: (...args: unknown[]) => unknown, ...args: unknown[]) => fn(...args),
}));
jest.mock('@shopify/react-native-skia', () => ({
  Canvas: require('react').forwardRef(() => null),
  Path: () => null,
  Rect: () => null,
  useCanvasRef: () => require('react').useRef(null),
  Skia: {
    Path: { Make: () => ({ toCmds: () => [] }) },
    PathBuilder: { Make: () => ({ reset() {}, moveTo() {}, lineTo() {}, build: () => ({ toCmds: () => [] }) }) },
  },
}));
jest.mock('../src/components/canvas/text-element', () => () => null);
jest.mock('../src/common/icons', () => ({ MyIcon: () => null }));
jest.mock('../src/filesystem', () => ({ FileSystem: { StaticPages: { Lines: 1, Math: 2 } } }));
jest.mock('../src/services/AlbumService', () => ({ AlbumService: {} }));
jest.mock('../src/utils/backgroundPatterns', () => ({ BACKGROUND_IMAGE_SOURCES: {} }));
jest.mock('react-native-view-shot', () => ({ captureRef: jest.fn() }));

const image = { id: 'image-1', imagePath: 'photo.jpg', x: 100, y: 100, width: 100, height: 100 };
const secondImage = { ...image, id: 'image-2', x: 250 };
const touch = (x = 150, fingers = 1, y = 150): any => ({
  touchHistory: {
    numberActiveTouches: fingers, indexOfSingleActiveTouch: 0, mostRecentTimeStamp: 1,
    touchBank: [{ touchActive: true, currentPageX: x, currentPageY: y, currentTimeStamp: 1 }],
  },
  nativeEvent: {
    pageX: x, pageY: y,
    touches: Array.from({ length: fingers }, (_, i) => ({ pageX: x + i * 30, pageY: y })),
  },
});
const gesture = (dx = 0, fingers = 1, x0 = 150, dy = 0, y0 = 150): any => ({
  x0, y0, moveX: x0 + dx, moveY: y0 + dy, dx, dy, numberActiveTouches: fingers,
});

let renderer: ReactTestRenderer;
let canvas: PanResponderCallbacks;
let resize: PanResponderCallbacks;
let onMoveElement: jest.Mock;
let onMoveEnd: jest.Mock;
let onImageClick: jest.Mock;
let props: React.ComponentProps<typeof Canvas>;

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  const responderSpy = jest.spyOn(PanResponder, 'create');
  onMoveElement = jest.fn();
  onMoveEnd = jest.fn();
  onImageClick = jest.fn();
  props = {
    images: [image, secondImage], currentEdited: { imageId: image.id },
    currentElementType: ElementTypes.Image, canvasWidth: 400, canvasHeight: 600,
    ratio: 1, zoom: 1, offset: { x: 0, y: 0 }, sideMargin: 0, canvasTop: 0,
    style: {}, background: undefined, sketchColor: '#000', sketchStrokeWidth: 2,
    onZoom: jest.fn(), onMoveCanvas: jest.fn(), onSketchStart: jest.fn(),
    onSketchStep: jest.fn(), onSketchEnd: jest.fn(), onTextChanged: jest.fn(),
    onCanvasClick: jest.fn(), onDeleteElement: jest.fn(),
    onMoveElement, onMoveEnd, onImageClick,
  };
  act(() => { renderer = create(<Canvas {...props} />); });
  [canvas, resize] = responderSpy.mock.calls.map(([callbacks]) => callbacks);
});

afterEach(() => {
  act(() => renderer.unmount());
  jest.restoreAllMocks();
});

function startDrag() {
  expect(canvas.onStartShouldSetPanResponder!(touch(), gesture())).toBe(true);
  canvas.onPanResponderGrant!(touch(), gesture());
  canvas.onPanResponderMove!(touch(170), gesture(20));
}

function expectCanvasResponsive() {
  expect(canvas.onStartShouldSetPanResponder!(touch(300), gesture(0, 1, 300))).toBe(true);
  expect(canvas.onMoveShouldSetPanResponder!(touch(300), gesture(0, 1, 300))).toBe(true);
  canvas.onPanResponderGrant!(touch(300), gesture(0, 1, 300));
  expect(onImageClick).toHaveBeenLastCalledWith(secondImage.id);
  canvas.onPanResponderMove!(touch(310), gesture(10, 1, 300));
  expect(onMoveElement).toHaveBeenLastCalledWith(MoveTypes.ImageMove, secondImage.id, [260, 100]);
  canvas.onPanResponderRelease!(touch(310, 0), gesture(10, 0, 300));
}

it('finishes a drag that returns to its starting point and accepts another image', () => {
  startDrag();
  canvas.onPanResponderMove!(touch(), gesture());
  expect(onMoveElement).toHaveBeenLastCalledWith(MoveTypes.ImageMove, image.id, [100, 100]);
  canvas.onPanResponderRelease!(touch(150, 0), gesture(0, 0));
  expect(onMoveEnd).toHaveBeenCalledTimes(1);
  expect(onMoveEnd).toHaveBeenLastCalledWith(MoveTypes.ImageMove, image.id);
  expectCanvasResponsive();
});

it('finishes movement when a second finger changes the drag into a pinch', () => {
  startDrag();
  canvas.onPanResponderMove!(touch(170, 2), gesture(20, 2));
  canvas.onPanResponderRelease!(touch(170, 0), gesture(20, 0));
  expect(onMoveEnd).toHaveBeenCalledTimes(1);
  expect(onMoveEnd).toHaveBeenLastCalledWith(MoveTypes.ImageMove, image.id);
  expectCanvasResponsive();
});

it('clears a pure pinch without saving a nonexistent image move', () => {
  canvas.onPanResponderGrant!(touch(), gesture());
  canvas.onPanResponderMove!(touch(150, 2), gesture(0, 2));
  canvas.onPanResponderRelease!(touch(150, 0), gesture(0, 0));
  expect(onMoveEnd).not.toHaveBeenCalled();
  expectCanvasResponsive();
});

it('finishes an interrupted drag once and releases the canvas', () => {
  startDrag();
  canvas.onPanResponderTerminate!(touch(), gesture(20));
  canvas.onPanResponderTerminate!(touch(), gesture(20));
  expect(onMoveEnd).toHaveBeenCalledTimes(1);
  expect(onMoveEnd).toHaveBeenLastCalledWith(MoveTypes.ImageMove, image.id);
  expectCanvasResponsive();
});

it('does not acquire the resize lock while merely negotiating responder ownership', () => {
  expect(resize.onStartShouldSetPanResponder!(touch(), gesture())).toBe(true);
  expectCanvasResponsive();
});

function grantResize(x = 200, y = 150) {
  // The actual MoveIcon sets its context only when ownership is granted.
  const icon = renderer.root.findByType(MoveIcon);
  const view = icon.findAll(node => typeof node.props.onResponderGrant === 'function')[0];
  act(() => view.props.onResponderGrant(touch(x, 1, y)));
  return view;
}

it.each(['onPanResponderRelease', 'onPanResponderTerminate'] as const)(
  'finishes a resize through %s and clears its old context', end => {
    const view = grantResize();
    resize.onPanResponderMove!(touch(220), gesture(20, 1, 200));
    view.props[end === 'onPanResponderRelease' ? 'onResponderRelease' : 'onResponderTerminate'](touch(220, 0));
    expect(onMoveEnd).toHaveBeenCalledTimes(1);
    expect(onMoveEnd).toHaveBeenLastCalledWith(MoveTypes.ImageResize, image.id);
    expectCanvasResponsive();
    expect(onMoveEnd).toHaveBeenLastCalledWith(MoveTypes.ImageMove, secondImage.id);
  },
);

it('does not save an empty resize when its handle is tapped', () => {
  const view = grantResize();
  view.props.onResponderRelease(touch(200, 0));
  expect(onMoveEnd).not.toHaveBeenCalled();
  expectCanvasResponsive();
});

it.each([
  { name: 'center', ratio: 1, zoom: 1, x: 260, y: 290, corner: [208, 212] },
  { name: 'inside edge', ratio: 1, zoom: 1, x: 245, y: 274, corner: [208, 212] },
  { name: 'outside edge', ratio: 1, zoom: 1, x: 276, y: 305, corner: [208, 212] },
  { name: 'scaled canvas', ratio: 0.5, zoom: 1, x: 140, y: 165, corner: [216, 224] },
  { name: 'zoomed canvas', ratio: 0.5, zoom: 2, x: 245, y: 274, corner: [208, 212] },
])('resizes smoothly when grabbed at the $name', ({ ratio, zoom, x, y, corner }) => {
  act(() => renderer.update(<Canvas {...props} ratio={ratio} zoom={zoom}
    sideMargin={40} canvasTop={60} offset={{ x: 20, y: 30 }} />));
  const view = grantResize(x, y);

  resize.onPanResponderMove!(touch(x, 1, y), gesture(0, 1, x, 0, y));
  expect(onMoveElement).toHaveBeenLastCalledWith(MoveTypes.ImageResize, image.id, [200, 200]);

  resize.onPanResponderMove!(touch(x + 8, 1, y + 12), gesture(8, 1, x, 12, y));
  expect(onMoveElement).toHaveBeenLastCalledWith(MoveTypes.ImageResize, image.id, corner);

  resize.onPanResponderMove!(touch(x, 1, y), gesture(0, 1, x, 0, y));
  expect(onMoveElement).toHaveBeenLastCalledWith(MoveTypes.ImageResize, image.id, [200, 200]);
  view.props.onResponderRelease(touch(x, 0, y));
});

it('releases the canvas even if finishing an image move throws', () => {
  startDrag();
  onMoveEnd.mockImplementationOnce(() => { throw new Error('save failed'); });
  expect(() => canvas.onPanResponderRelease!(touch(170, 0), gesture(20, 0))).toThrow('save failed');
  expectCanvasResponsive();
});

it('uses the current move completion callback after rerendering', () => {
  const latestOnMoveEnd = jest.fn();
  act(() => renderer.update(<Canvas {...props} onMoveEnd={latestOnMoveEnd} />));
  startDrag();
  canvas.onPanResponderRelease!(touch(170, 0), gesture(20, 0));
  expect(onMoveEnd).not.toHaveBeenCalled();
  expect(latestOnMoveEnd).toHaveBeenCalledWith(MoveTypes.ImageMove, image.id);
});
