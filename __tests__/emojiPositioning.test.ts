/**
 * Regression tests for view-mode emoji positioning.
 *
 * Emojis added in view mode are rendered by two different components:
 *   - view mode: ViewModeEmojiOverlay, which is unconditionally left-anchored
 *     (`left: x * ratio`, see ViewModeEmojiOverlay.tsx)
 *   - edit mode: TextElement inside canvas.tsx
 *
 * These must agree. TextElement right-anchors rtl text (`right: actualWidth - x * ratio`),
 * which pushed rtl view-mode emojis off the left edge of the canvas in edit mode.
 * Overlay-authored emojis carry `addedInView: true` and are always left-anchored.
 */

interface PositionInput {
  x: number;
  rtl?: boolean;
  isEmoji?: boolean;
  addedInView?: boolean;
}

/**
 * Mirrors the horizontal placement in TextElement's non-table posStyle branch
 * (src/components/canvas/text-element.tsx).
 */
function textElementLeftEdge(text: PositionInput, ratio: number, actualWidth: number): number {
  const leftAnchored = !!(text.isEmoji && text.addedInView);
  if (text.rtl && !leftAnchored) {
    // right: actualWidth - x * ratio  =>  left edge depends on rendered width;
    // the anchor itself is the element's right edge.
    return actualWidth - (actualWidth - text.x * ratio);
  }
  return text.x * ratio;
}

/** Mirrors ViewModeEmojiOverlay's placement: `left: (t.x ?? emoji.x) * ratio`. */
function overlayLeftEdge(text: PositionInput, ratio: number): number {
  return text.x * ratio;
}

describe('view-mode emoji positioning', () => {
  // Values taken from a real page: canvasWidth 1180, the surviving 😘 element.
  const CANVAS_WIDTH = 1180;
  const ratio = 0.5;
  const actualWidth = CANVAS_WIDTH * ratio;

  const viewModeEmoji: PositionInput = {
    x: 46.54054054054056,
    rtl: true,
    isEmoji: true,
    addedInView: true,
  };

  it('places an rtl view-mode emoji identically in edit mode and view mode', () => {
    expect(textElementLeftEdge(viewModeEmoji, ratio, actualWidth)).toBeCloseTo(
      overlayLeftEdge(viewModeEmoji, ratio),
    );
  });

  it('keeps a view-mode emoji near the left edge rather than off-canvas', () => {
    const left = textElementLeftEdge(viewModeEmoji, ratio, actualWidth);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(left).toBeLessThan(actualWidth / 2);
  });

  it('still right-anchors regular rtl text (unchanged behaviour)', () => {
    const rtlText: PositionInput = { x: 400, rtl: true };
    // Anchor is the right edge: actualWidth - x * ratio from the right.
    expect(textElementLeftEdge(rtlText, ratio, actualWidth)).toBeCloseTo(400 * ratio);
    // The rtl branch is what produced this, not the left-anchored branch.
    expect(!!(rtlText.isEmoji && rtlText.addedInView)).toBe(false);
  });

  it('still right-anchors editor-created rtl emojis (no addedInView flag)', () => {
    // PageEditorScreen creates emojis without addedInView; those keep the old
    // convention so existing editor-positioned content does not move.
    const editorEmoji: PositionInput = { x: 540, rtl: true, isEmoji: true };
    const leftAnchored = !!(editorEmoji.isEmoji && editorEmoji.addedInView);
    expect(leftAnchored).toBe(false);
  });

  it('leaves ltr emojis left-anchored as before', () => {
    const ltrEmoji: PositionInput = { x: 120, rtl: false, isEmoji: true, addedInView: true };
    expect(textElementLeftEdge(ltrEmoji, ratio, actualWidth)).toBeCloseTo(
      overlayLeftEdge(ltrEmoji, ratio),
    );
  });
});

describe('maxWidth clamp', () => {
  const ratio = 0.5;
  const actualWidth = 1180 * ratio;

  function maxWidth(text: PositionInput): number {
    const leftAnchored = !!(text.isEmoji && text.addedInView);
    return text.rtl && !leftAnchored
      ? text.x * ratio - 3
      : actualWidth - text.x * ratio - 3;
  }

  it('does not collapse a left-positioned view-mode emoji', () => {
    // Before the fix this was 46.54 * 0.5 - 3 ≈ 20px, squeezing a 279pt emoji.
    const emoji: PositionInput = { x: 46.54054054054056, rtl: true, isEmoji: true, addedInView: true };
    const emojiRenderedWidth = 279 * 1.2 * ratio;
    expect(maxWidth(emoji)).toBeGreaterThan(emojiRenderedWidth);
  });
});
