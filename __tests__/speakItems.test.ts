import { deriveSpeakItems } from '../src/utils/pageUtils';
import { SketchTiles, SketchText } from '../src/types/Album';

const tiles = (words: string[]): SketchTiles => ({
  id: 'page_tiles',
  words: words.map((text, i) => ({ text, originalIndices: [i] })),
  fontSize: 0.2,
  backgroundColor: '#fff',
  textColor: '#000',
  rtl: false,
  y: 100,
} as SketchTiles);

const title = (text: string): SketchText => ({
  id: 'page_title_text',
  text,
  fontSize: 20,
  color: '#000',
  rtl: false,
  alignment: 'Left',
  x: 0,
  y: 0,
} as SketchText);

test('tiles are spoken in source order, not reversed for RTL', () => {
  expect(deriveSpeakItems(tiles(['שלום', 'עולם']), undefined)).toEqual(['שלום', 'עולם']);
});

// A title is spoken word-by-word, not as one utterance, so each word can be
// highlighted as it is read — matching how recorded audio highlights the title
// via wordTimings. TextElement splits the title on /\s+/ and highlights index
// N, so the spoken items must line up with that same split.
test('a title is split into words so each can be highlighted', () => {
  expect(deriveSpeakItems(undefined, title('Hello world'))).toEqual(['Hello', 'world']);
});

test('a single-word title is one item', () => {
  expect(deriveSpeakItems(undefined, title('Hello'))).toEqual(['Hello']);
});

test('title splitting collapses runs of whitespace, matching TextElement', () => {
  expect(deriveSpeakItems(undefined, title('a   b\nc'))).toEqual(['a', 'b', 'c']);
});

test('tiles win over a title if both are somehow present', () => {
  expect(deriveSpeakItems(tiles(['a', 'b']), title('ignored'))).toEqual(['a', 'b']);
});

test('a whitespace-only title counts as no title', () => {
  expect(deriveSpeakItems(undefined, title('   '))).toBeNull();
});

test('an empty title counts as no title', () => {
  expect(deriveSpeakItems(undefined, title(''))).toBeNull();
});

test('tiles with no words fall through to the title', () => {
  expect(deriveSpeakItems(tiles([]), title('Fallback'))).toEqual(['Fallback']);
});

test('tiles win over a title and keep multi-word tile text intact', () => {
  // A tile may hold merged words; that tile is one utterance, unlike a title
  // which splits per word.
  const merged: any = {
    ...tiles(['a']),
    words: [{ text: 'two words', originalIndices: [0, 1] }],
  };
  expect(deriveSpeakItems(merged, undefined)).toEqual(['two words']);
});

test('neither tiles nor title yields null', () => {
  expect(deriveSpeakItems(undefined, undefined)).toBeNull();
});
