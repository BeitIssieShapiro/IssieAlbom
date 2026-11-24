// IssieAlbum end to end: creating an album, the page editor's tools, view mode (emojis added on a
// viewed page), and deleting the album. Run on iPad or iPhone simulators (see .detoxrc.js).
// The canvas is drawn by Skia, so each step checks the page's content through hidden views (dev
// builds only): the editor's `editor-state` ("strokes:2 texts:1 emojis:1 ...") and, in view mode,
// each page's `page-state-<n>` ("viewEmojis:1 selected:1").
import { by, device, element, expect, waitFor } from 'detox';
import { execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

const ALBUM = 'E2E Album';
const SCREENSHOT_DIR = process.env.E2E_SCREENSHOT_DIR;

type State = Record<string, string>;

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function shot(name: string) {
  const file = await device.takeScreenshot(name);
  if (SCREENSHOT_DIR) fs.copyFileSync(file, path.join(SCREENSHOT_DIR, `${device.getPlatform()}-${name}.png`));
}

async function readLabel(id: string): Promise<State> {
  const attrs: any = await element(by.id(id)).getAttributes();
  const label: string = attrs.label ?? attrs.elements?.[0]?.label ?? '';
  return Object.fromEntries(label.split(' ').map(kv => kv.split(':') as [string, string]));
}

const count = (s: State, key: string) => Number(s[key] ?? 0);

// waits until the state passes the check (saving and loading finish asynchronously)
async function expectLabel(id: string, what: string, check: (s: State) => boolean, timeout = 10000) {
  const until = Date.now() + timeout;
  let s = await readLabel(id);
  while (!check(s) && Date.now() < until) {
    await sleep(300);
    s = await readLabel(id);
  }
  if (!check(s)) throw new Error(`${id}: expected ${what}, got ${JSON.stringify(s)}`);
  return s;
}

const editorState = (what: string, check: (s: State) => boolean, timeout?: number) =>
  expectLabel('editor-state', what, check, timeout);
const pageState = (page: number, what: string, check: (s: State) => boolean, timeout?: number) =>
  expectLabel(`page-state-${page}`, what, check, timeout);

async function tapId(id: string, timeout = 5000) {
  await waitFor(element(by.id(id))).toExist().withTimeout(timeout);
  await sleep(300); // tool panels and menus slide in
  await element(by.id(id)).tap();
}

// swipes the tool strip or the tool panel until the element shows (on a phone they scroll). Detox's
// scroll() needs the whole scroll view on screen, and these run past its edge: swipes near their
// top are used instead.
async function scrollTo(id: string, scrollView: string, pct = 100) {
  await waitFor(element(by.id(id))).toExist().withTimeout(5000);
  for (let i = 0; ; i++) {
    try {
      await waitFor(element(by.id(id))).toBeVisible(pct).withTimeout(400);
      return;
    } catch (e) {
      if (i >= 6) throw e;
      await element(by.id(scrollView)).swipe('up', 'slow', 0.15, 0.5, 0.15);
    }
  }
}

// a tool in the tool strip
async function tool(id: string) {
  await scrollTo(id, 'editor-toolbar');
  await element(by.id(id)).tap();
}

// a button in the tool panel: Detox reports it as partly covered, though the tap lands. The step
// after it checks what the tap did.
async function tapPanelButton(id: string) {
  await waitFor(element(by.id(id))).toExist().withTimeout(5000);
  await sleep(500);
  try { await element(by.id(id)).tap(); } catch { }
}

const canvas = () => element(by.id('editor-canvas'));

// a straight stroke on the page, from (fx, fy) as fractions of its size
async function stroke(direction: 'up' | 'down' | 'left' | 'right', offset: number, fx: number, fy: number) {
  await canvas().swipe(direction, 'slow', offset, fx, fy);
}

// picks an emoji from the emoji keyboard (it opens at the smileys), by its name ("grinning face").
// Other emoji keyboards, closed, are mounted too: the one that can be tapped is used.
async function pickEmoji(name: string) {
  const id = `emoji-${name}`;
  await waitFor(element(by.id(id)).atIndex(0)).toExist().withTimeout(5000);
  await sleep(800); // the keyboard slides in
  for (let i = 0; i < 4; i++) {
    try {
      await element(by.id(id)).atIndex(i).tap();
      return;
    } catch (e) {
      if (i === 3) throw e;
    }
  }
}

async function deleteAlbum(name: string) {
  try {
    await waitFor(element(by.id(`album-menu-${name}`))).toExist().withTimeout(3000);
  } catch {
    return; // not there
  }
  await element(by.id(`album-menu-${name}`)).tap();
  await tapId('album-menu-delete');
  await waitFor(element(by.text('Delete'))).toExist().withTimeout(3000);
  await element(by.text('Delete')).tap();
  await waitFor(element(by.id(`album-card-${name}`))).not.toExist().withTimeout(5000);
}

describe('album features', () => {
  beforeAll(async () => {
    await device.launchApp({
      newInstance: true, launchArgs: { e2e: '1' },
      permissions: { camera: 'YES', microphone: 'YES', photos: 'YES' },
    });
    if (device.getPlatform() === 'android') {
      // (Detox's permissions option is iOS only)
      execSync(`adb -s ${device.id} shell pm grant org.issieshapiro.issiealbum android.permission.RECORD_AUDIO`);
    }
    await waitFor(element(by.id('new-album-btn'))).toExist().withTimeout(20000);
    await deleteAlbum(ALBUM);
  });

  afterAll(async () => {
    if (process.env.E2E_KEEP) return; // keep the album and screen, to look at after a failure
    try { await tapId('editor-done-btn', 1000); } catch { }
    try { await tapId('album-home-btn', 2000); } catch { }
    try { await deleteAlbum(ALBUM); } catch { }
  });

  it('creates an album, which opens its first page in the editor', async () => {
    await tapId('new-album-btn');
    await waitFor(element(by.id('new-album-name'))).toExist().withTimeout(3000);
    await element(by.id('new-album-name')).typeText(ALBUM);
    await element(by.id('new-album-create')).tap();
    await editorState('an empty first page', s => s.page === '1/1' && count(s, 'strokes') === 0, 15000);
  });

  it('draws with the pen, and undoes and redoes it', async () => {
    await tool('tool-pen');
    await stroke('right', 0.4, 0.2, 0.2);
    await editorState('a stroke with its points', s => count(s, 'strokes') === 1 && Number(s.pts) > 10);
    await element(by.id('editor-undo')).tap();
    await editorState('the stroke undone', s => count(s, 'strokes') === 0 && count(s, 'redo') === 1);
    await element(by.id('editor-redo')).tap();
    await editorState('the stroke redone', s => count(s, 'strokes') === 1);
    await shot('pen');
  });

  it('draws in another color', async () => {
    await tapId('pen-color-#FF0000');
    await stroke('right', 0.4, 0.2, 0.3);
    await editorState('two strokes', s => count(s, 'strokes') === 2);
  });

  it('adds an emoji in the editor', async () => {
    await tool('tool-emoji'); // (opens the emoji keyboard)
    await pickEmoji('grinning face');
    await editorState('an emoji', s => count(s, 'emojis') === 1);
    await shot('editor-emoji');
  });

  it('colors the page background', async () => {
    await tool('tool-page');
    await tapPanelButton('bg-color-#E6F3FF');
    await editorState('a light blue page', s => s.bg === '#E6F3FF');
  });

  it('writes a title', async () => {
    await tool('tool-text');
    await tapPanelButton('text-title-btn');
    await waitFor(element(by.id('text-input-active'))).toExist().withTimeout(5000);
    await element(by.id('text-input-active')).typeText('Hello');
    // the panel's close button ends the editing (above the keyboard, which covers most of a phone)
    await tapId('tool-panel-close');
    await editorState('a title', s => count(s, 'texts') === 1);
    await shot('title');
  });

  it('records audio for the page', async () => {
    await tool('tool-audio');
    await waitFor(element(by.id('audio-record'))).toExist().withTimeout(5000);
    await sleep(500);
    // while recording, the app's timers keep it busy: Detox would wait for it to be idle
    await device.disableSynchronization();
    try {
      try { await element(by.id('audio-record')).tap(); } catch { } // (see tapPanelButton)
      await sleep(2500);
      try { await element(by.id('audio-record')).tap(); } catch { }
      await sleep(1500);
    } finally {
      await device.enableSynchronization();
    }
    await editorState('a recording', s => count(s, 'audio') === 1, 10000);
  });

  it('adds a page, and moves between pages', async () => {
    await tool('tool-add-page');
    await editorState('an empty second page', s => s.page === '2/2' && count(s, 'strokes') === 0, 10000);
    await tapId('editor-prev-page');
    await editorState('the first page, with its content', s => s.page === '1/2' && count(s, 'strokes') === 2 &&
      count(s, 'texts') === 1 && count(s, 'emojis') === 1 && count(s, 'audio') === 1 && s.bg === '#E6F3FF', 10000);
    await tapId('editor-next-page');
    await editorState('the second page', s => s.page === '2/2', 10000);
  });

  it('deletes a page', async () => {
    await tool('tool-page');
    await tapPanelButton('page-delete');
    await waitFor(element(by.text('Delete'))).toExist().withTimeout(3000);
    await element(by.text('Delete')).tap();
    await editorState('one page left', s => s.page === '1/1', 10000);
  });

  it('adds an emoji to a page in view mode', async () => {
    await tapId('editor-done-btn');
    await waitFor(element(by.id('view-emoji-btn'))).toExist().withTimeout(10000);
    await tapId('view-emoji-btn');
    await pickEmoji('grinning face'); // the app crashed here (rn-emoji-keyboard and React Native 0.88)
    await pageState(1, 'an emoji, selected', s => count(s, 'viewEmojis') === 1 && count(s, 'selected') === 1);
    await shot('view-emoji');
  });

  it('undoes, redoes and deletes the emoji in view mode', async () => {
    await tapId('view-undo-btn');
    await pageState(1, 'no emoji', s => count(s, 'viewEmojis') === 0);
    await tapId('view-redo-btn');
    await pageState(1, 'the emoji back', s => count(s, 'viewEmojis') === 1);
    await tapId('view-emoji-btn');
    await pickEmoji('grinning face');
    await pageState(1, 'two emojis', s => count(s, 'viewEmojis') === 2);
    await tapId('view-delete-emoji-btn');
    await pageState(1, 'one emoji left', s => count(s, 'viewEmojis') === 1);
  });

  it('keeps the page after leaving the album and opening it again', async () => {
    await tapId('album-home-btn');
    await tapId(`album-card-${ALBUM}`, 10000);
    await pageState(1, 'the view-mode emoji', s => count(s, 'viewEmojis') === 1, 10000);
    // back in the editor: everything is there (the emoji added in view mode too)
    await tapId('album-edit-btn');
    await editorState('the saved page', s => count(s, 'strokes') === 2 && count(s, 'texts') === 1 &&
      count(s, 'emojis') === 2 && count(s, 'audio') === 1 && s.bg === '#E6F3FF', 10000);
    await shot('reopened');
    await tapId('editor-done-btn');
    await tapId('album-home-btn', 10000);
    await waitFor(element(by.id(`album-card-${ALBUM}`))).toExist().withTimeout(10000);
  });
});
