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

test('a title alone becomes a single item', () => {
  expect(deriveSpeakItems(undefined, title('Hello world'))).toEqual(['Hello world']);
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

test('neither tiles nor title yields null', () => {
  expect(deriveSpeakItems(undefined, undefined)).toBeNull();
});
