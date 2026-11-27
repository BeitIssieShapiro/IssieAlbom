/**
 * Page model: legacy -> v2 migration, and compiling the edit queue into the
 * elements that are drawn (later entries win, deletes remove, position updates merge).
 */
import {
    compileQueueToElements, convertV2ToLegacy, loadPageWithMigration, migratePageToV2, queueFromPage,
} from '../src/utils/pageUtils';
import { AlbumPageLegacy, AlbumPageV2, isLegacyPage, isPageV2 } from '../src/types/Album';
import { getFolderName, validateAlbumName } from '../src/utils/albumNameValidator';
import { detectLanguageFromText } from '../src/utils/languageDetection';

const legacy: AlbumPageLegacy = {
    id: 'p1', pageNumber: 1, backgroundPath: '/bg.jpg',
    elements: [
        { id: 'd1', type: 'drawing', x: 0, y: 0, width: 0, height: 0, content: JSON.stringify({ path: 'M0 0 L1 1', color: '#f00', strokeWidth: 5 }) },
        { id: 't1', type: 'text', x: 10, y: 20, width: 100, height: 30, content: 'שלום', fontSize: 24 },
        { id: 'i1', type: 'image', x: 1, y: 2, width: 200, height: 100, content: '/imgs/a.jpg' },
        { id: 'bad', type: 'drawing', x: 0, y: 0, width: 0, height: 0, content: '{broken' },
    ] as any,
};

describe('migration', () => {
    beforeEach(() => jest.spyOn(console, 'warn').mockImplementation(() => { }));

    test('legacy pages become v2 queues with background, path, text and image entries', () => {
        const v2 = migratePageToV2(legacy);
        expect(v2.version).toBe('2.0');
        expect(v2.elements.map(e => e.type)).toEqual(['background', 'path', 'text', 'image']); // broken drawing skipped
        const [, path, text, image] = v2.elements;
        expect(path.elem).toMatchObject({ id: 'd1', color: '#f00', strokeWidth: 5, isEraser: false });
        expect(text.elem).toMatchObject({ id: 't1', text: 'שלום', fontSize: 24, x: 10, y: 20 });
        expect(image.elem).toMatchObject({ src: { uri: 'file:///imgs/a.jpg' }, aspectRatio: 2 });
    });

    test('v2 -> legacy keeps text and images (file:// stripped)', () => {
        const back = convertV2ToLegacy(migratePageToV2(legacy));
        expect(back.elements.map(e => e.type)).toEqual(['drawing', 'text', 'image']);
        expect(back.elements[2].content).toBe('/imgs/a.jpg');
        expect(JSON.parse(back.elements[0].content)).toMatchObject({ path: 'M0 0 L1 1', color: '#f00' });
    });

    test('loadPageWithMigration only migrates legacy pages; queueFromPage loads every entry', () => {
        const v2: AlbumPageV2 = { id: 'x', pageNumber: 2, backgroundPath: null, version: '2.0', elements: [{ type: 'text', elem: { id: 'a' } }] } as any;
        expect(isPageV2(v2)).toBe(true);
        expect(isLegacyPage(legacy)).toBe(true);
        expect(loadPageWithMigration(v2)).toBe(v2);
        expect(queueFromPage(legacy).getQueueLength()).toBe(4);
    });
});

describe('compileQueueToElements', () => {
    test('later versions win and deletes remove', () => {
        const r = compileQueueToElements([
            { type: 'text', elem: { id: 't', text: 'a' } },
            { type: 'text', elem: { id: 't', text: 'ab' } },
            { type: 'path', elem: { id: 'p1' } },
            { type: 'path', elem: { id: 'p2' } },
            { type: 'pathDelete', elem: { id: 'p1' } },
            { type: 'line', elem: { id: 'l' } },
            { type: 'lineDelete', elem: { id: 'l' } },
        ]);
        expect(r.texts).toEqual([{ id: 't', text: 'ab' }]);
        expect(r.paths.map(p => p.id)).toEqual(['p2']);
        expect(r.lines).toEqual([]);
    });

    test('position updates merge onto the full image/audio and are ignored for unknown ids', () => {
        const r = compileQueueToElements([
            { type: 'image', elem: { id: 'i', imagePath: 'a.jpg', x: 0, y: 0, width: 10, height: 10, rotation: 30 } },
            { type: 'imagePosition', elem: { id: 'i', x: 5, y: 6, width: 20, height: 20 } },
            { type: 'imagePosition', elem: { id: 'ghost', x: 1, y: 1, width: 1, height: 1 } },
            { type: 'audio', elem: { id: 'a', audioPath: 'r.m4a', x: 0, y: 0, wordTimings: [1] } },
            { type: 'audioPosition', elem: { id: 'a', x: 9, y: 9 } },
        ]);
        expect(r.images).toEqual([{ id: 'i', imagePath: 'a.jpg', x: 5, y: 6, width: 20, height: 20, rotation: 30 }]);
        expect(r.audios).toEqual([{ id: 'a', audioPath: 'r.m4a', x: 9, y: 9, wordTimings: [1] }]);
    });

    test('tiles and background pattern: latest wins, tilesDelete clears', () => {
        const r1 = compileQueueToElements([
            { type: 'tiles', elem: { id: 'tiles', words: ['a'] } },
            { type: 'backgroundPattern', elem: { pattern: { type: 'dots' } } },
            { type: 'backgroundPattern', elem: { pattern: { type: 'lines' } } },
        ]);
        expect(r1.tiles).toMatchObject({ words: ['a'] });
        expect(r1.backgroundPattern).toEqual({ type: 'lines' });

        const r2 = compileQueueToElements([{ type: 'tiles', elem: { id: 'tiles' } }, { type: 'tilesDelete' }]);
        expect(r2.tiles).toBeUndefined();
    });
});

describe('album names', () => {
    test.each([
        ['My album', true, undefined],
        ['  אלבום  ', true, undefined],
        ['', false, 'EMPTY'],
        ['   ', false, 'EMPTY'],
        ['a/b', false, 'INVALID_CHARS'],
        ['what?', false, 'INVALID_CHARS'],
        ['..', false, 'RESERVED_NAME'],
        ['con', false, 'RESERVED_NAME'],
        ['x'.repeat(256), false, 'TOO_LONG'],
    ])('%p -> valid=%p', (name, isValid, errorCode) => {
        expect(validateAlbumName(name)).toEqual(errorCode ? { isValid, errorCode } : { isValid });
    });

    test('folder name is the trimmed name', () => expect(getFolderName('  a b ')).toBe('a b'));
});

test.each([
    ['', 'en'], ['hello', 'en'], ['שלום עולם', 'he'], ['مرحبا', 'ar'], ['123 !!', 'en'],
    ['iPad של אמא', 'he'], // >30% Hebrew letters wins
])('detectLanguageFromText(%p) = %p', (text, lang) => expect(detectLanguageFromText(text)).toBe(lang));
