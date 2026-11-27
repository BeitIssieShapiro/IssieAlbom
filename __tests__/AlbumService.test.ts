/**
 * Album folders on disk (react-native-fs is the shared in-memory fake).
 */
jest.mock('react-native-fs', () => require('../test-utils/issie-shared/fs').createFsMock());

import RNFS from 'react-native-fs';
import { AlbumService } from '../src/services/AlbumService';

const fs: any = RNFS;
const ROOT = '/docs/albums';
const meta = (id: string) => JSON.parse(fs.__read(`${ROOT}/${id}/metadata.json`));

beforeEach(() => {
    fs.__reset();
    jest.spyOn(console, 'log').mockImplementation(() => { });
    jest.spyOn(console, 'warn').mockImplementation(() => { });
});

test('createAlbum lays out the folder structure, metadata and a first page', async () => {
    const album = await AlbumService.createAlbum('  Trip  ', 1024, 768);
    expect(album).toMatchObject({ id: 'Trip', name: 'Trip', path: `${ROOT}/Trip`, previewImagePath: null });
    for (const d of ['pages', 'resources/images', 'resources/recordings', 'resources/backgrounds', 'resources/stickers']) {
        expect(await fs.exists(`${ROOT}/Trip/${d}`)).toBe(true);
    }
    expect(meta('Trip')).toMatchObject({ id: 'Trip', pageCount: 1, canvasWidth: 1024, canvasHeight: 768 });
    const pages = await fs.readDir(`${ROOT}/Trip/pages`);
    expect(pages).toHaveLength(1);
    expect(JSON.parse(fs.__read(pages[0].path))).toMatchObject({ pageNumber: 1, version: '2.0', elements: [] });
});

test('createAlbum rejects invalid and duplicate names with translatable codes', async () => {
    await expect(AlbumService.createAlbum('a/b', 1, 1)).rejects.toThrow('VALIDATION_ERROR:INVALID_CHARS');
    await AlbumService.createAlbum('dup', 1, 1);
    await expect(AlbumService.createAlbum(' dup ', 1, 1)).rejects.toThrow('VALIDATION_ERROR:DUPLICATE_NAME');
});

test('getAllAlbums lists albums newest first, skips broken folders, resolves thumbnails', async () => {
    const now = jest.spyOn(Date, 'now');
    now.mockReturnValue(1000);
    await AlbumService.createAlbum('old', 1, 1);
    now.mockReturnValue(2000);
    await AlbumService.createAlbum('new', 1, 1);
    now.mockRestore();
    fs.__put(`${ROOT}/broken/metadata.json`, '{not json');
    fs.__put(`${ROOT}/no-meta/x.txt`, '');
    fs.__put(`${ROOT}/stray.txt`, '');
    fs.__put('/tmp/shot.jpg', 'jpg');
    await AlbumService.generateThumbnail('old', 'file:///tmp/shot.jpg');

    const albums = await AlbumService.getAllAlbums();
    expect(albums.map(a => a.id)).toEqual(['new', 'old']);
    expect(albums[1].previewImagePath).toMatch(/\/old\/thumbnail_\d+\.jpg$/);
    expect(albums[0].previewImagePath).toBeNull();
});

test('generateThumbnail replaces older thumbnails', async () => {
    await AlbumService.createAlbum('a', 1, 1);
    fs.__put(`${ROOT}/a/thumbnail_1.jpg`, 'old');
    fs.__put('/tmp/s.jpg', 'new');
    await AlbumService.generateThumbnail('a', '/tmp/s.jpg');
    const thumbs = (await fs.readDir(`${ROOT}/a`)).filter((f: any) => f.name.startsWith('thumbnail_'));
    expect(thumbs).toHaveLength(1);
    expect(meta('a').thumbnailPath).toBe(thumbs[0].name);
});

test('rename moves the folder and updates the id; same name is a no-op; duplicates rejected', async () => {
    await AlbumService.createAlbum('a', 1, 1);
    await AlbumService.createAlbum('b', 1, 1);
    await expect(AlbumService.updateAlbumName('a', 'b')).rejects.toThrow('DUPLICATE_NAME');
    await expect(AlbumService.updateAlbumName('a', '')).rejects.toThrow('VALIDATION_ERROR:EMPTY');
    await AlbumService.updateAlbumName('a', ' a ');
    expect(await AlbumService.albumExists('a')).toBe(true);

    await AlbumService.updateAlbumName('a', 'c');
    expect(await AlbumService.albumExists('a')).toBe(false);
    expect(meta('c').id).toBe('c');
    expect((await fs.readDir(`${ROOT}/c/pages`))).toHaveLength(1);
});

test('markAlbumAsViewed sets the flag once; deleteAlbum removes everything', async () => {
    await AlbumService.createAlbum('v', 1, 1);
    await AlbumService.markAlbumAsViewed('v');
    expect(meta('v').hasBeenViewed).toBe(true);
    const writes = fs.writeFile.mock.calls.length;
    await AlbumService.markAlbumAsViewed('v');
    expect(fs.writeFile.mock.calls.length).toBe(writes);

    await AlbumService.deleteAlbum('v');
    expect(await fs.exists(`${ROOT}/v/pages`)).toBe(false);
    await AlbumService.deleteAlbum('never-existed'); // no throw
});
