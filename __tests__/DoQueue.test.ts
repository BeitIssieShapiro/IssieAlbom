/**
 * The editor's undo/redo queue: every page edit is a queue entry, and the page
 * is rebuilt from the queue (compileQueueToElements).
 */
import DoQueue from '../src/utils/DoQueue';

const flush = () => new Promise(r => setTimeout(r, 0));

test('undo/redo move entries between the done and undo stacks', () => {
    const q = new DoQueue();
    q.pushText({ id: 't1', text: 'a' });
    q.pushText({ id: 't1', text: 'ab' });
    expect(q.canUndo()).toBe(true);
    expect(q.canRedo()).toBe(false);

    expect(q.undo()).toBe(true);
    expect(q.getAll().map(e => e.elem.text)).toEqual(['a']);
    expect(q.canRedo()).toBe(true);

    expect(q.redo()).toBe(true);
    expect(q.getAll().map(e => e.elem.text)).toEqual(['a', 'ab']);
    expect(q.redo()).toBe(false);
});

test('a new edit clears the redo stack', async () => {
    const q = new DoQueue();
    q.pushPath({ id: 'p1' });
    q.undo();
    q.pushPath({ id: 'p2' });
    await flush();
    expect(q.canRedo()).toBe(false);
});

test('pushMany is undone and redone as one step', () => {
    const q = new DoQueue();
    q.pushText({ id: 'before' });
    q.pushMany([{ type: 'text', elem: { id: 'a' } }, { type: 'image', elem: { id: 'b' } }, { type: 'line', elem: { id: 'c' } }]);
    expect(q.getQueueLength()).toBe(4);

    q.undo();
    expect(q.getAll().map(e => e.elem.id)).toEqual(['before']);
    q.redo();
    expect(q.getAll().map(e => e.elem.id)).toEqual(['before', 'a', 'b', 'c']);
});

test('the page background cannot be undone, nor anything before a baseline', () => {
    const q = new DoQueue();
    q.add({ type: 'background', elem: { type: 'blank' } });
    expect(q.canUndo()).toBe(false);
    expect(q.undo()).toBe(false);

    q.pushText({ id: 'loaded' }); // e.g. the content the page was opened with
    const baseline = q.getQueueLength();
    q.pushText({ id: 'new' });
    expect(q.undo(baseline)).toBe(true);
    expect(q.canUndo(baseline)).toBe(false);
    expect(q.undo(baseline)).toBe(false);
    expect(q.getAll().map(e => e.type === 'background' ? 'background' : e.elem.id)).toEqual(['background', 'loaded']);
});

test('popDraft removes only a trailing draft entry', () => {
    const q = new DoQueue();
    q.pushText({ id: 't' });
    expect(q.popDraft()).toBeUndefined();
    q.pushText({ id: 't', draft: true });
    expect(q.popDraft()!.elem.draft).toBe(true);
    expect(q.getQueueLength()).toBe(1);
});

test('clearing undo deletes attachments only when no remaining entry uses them', async () => {
    const removed: string[] = [];
    const q = new DoQueue(async (name) => { removed.push(name); });
    q.pushAudio({ id: 'a1', audioPath: 'rec1.m4a' });
    q.pushAudioPosition({ id: 'a1', audioPath: 'rec1.m4a', x: 5 }); // same file still referenced
    q.pushImage({ id: 'i1', imagePath: 'img1.jpg' });
    q.undo(); // image -> undo stack
    q.undo(); // position -> undo stack (rec1 still used by the first entry)

    q.pushText({ id: 'new' }); // new edit drops the undo stack
    await flush();
    expect(removed).toEqual(['img1.jpg']);
});

test('pushTable strips render-only fields', () => {
    const q = new DoQueue();
    q.pushTable({ id: 'tb', rows: 2, minHeights: [1, 2], clone: () => null });
    expect(q.getAll()[0].elem).toEqual({ id: 'tb', rows: 2 });
});

test('getBackgroundMetadata is a v2 page with only a background', () => {
    expect(JSON.parse(DoQueue.getBackgroundMetadata('lines'))).toEqual({
        version: '2.0', elements: [{ type: 'background', elem: { type: 'lines' } }],
    });
});
