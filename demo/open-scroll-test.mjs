// Headless check of the scroll position and the keyboard focus when an avatar
// is opened from far down the gallery and closed again, at a phone, a phone on
// its side, a tablet and a desktop size:
//
// - the viewer opens at the top of the page, with the stage in view;
// - Previous, Next and a level change do not scroll;
// - browser back returns the gallery to the scroll position it was left at,
//   with focus on the card that was opened; forward returns the viewer to
//   where it was left;
// - a gallery left by the forward button comes back where it was scrolled to,
//   also when it was scrolled a moment before, and without focus on a card
//   that is far off screen;
// - "All avatars" and Escape land on the card as well;
// - on the gallery, the site name scrolls to the top and focuses the heading,
//   and a Cmd or Ctrl click on it does not;
// - when the history cannot be written, a card opens by a page load.
//
//   npm run demo:test:scroll                    starts Vite on a free port itself
//   DEMO_URL=http://localhost:5173/ npm run demo:test:scroll
//   BROWSER=webkit npm run demo:test:scroll     chromium (default) or webkit
//   CHROMIUM_PATH=…                             another Chromium than Playwright's own
//
// Exits 1 when a check fails. Needs out/ from `npm run build`.

/* global document, window, history, requestAnimationFrame */

import { join, resolve } from 'node:path';
import { chromium, webkit } from 'playwright';
import { browserArgs } from './test-site.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const SIZES = [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
];
const WANTED = 'Sports_Male_01'; // far down the gallery; the last card when it is not there

const ENGINE = process.env.BROWSER === 'webkit' ? 'webkit' : 'chromium';
let server = null;
let browser = null;
let base = process.env.DEMO_URL;

let failed = false;
function check(size, what, ok, detail) {
  if (!ok) failed = true;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${ENGINE} ${size.width}x${size.height} ${what}${ok ? '' : `: ${JSON.stringify(detail)}`}`);
}

async function run(size) {
  const context = await browser.newContext({ viewport: size, hasTouch: size.width < 900, isMobile: size.width < 900 });
  const page = await context.newPage();
  page.on('pageerror', (e) => {
    console.error('page error:', e.message);
    failed = true;
  });

  // Two frames, so that a scroll the browser restores by itself has landed.
  const settle = () => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const view = async (name) => {
    await page.waitForFunction((v) => document.body.dataset.view === v, name);
    await settle();
  };
  const loaded = (id) => page.waitForFunction((n) => document.body.dataset.ready === n, id, { timeout: 60_000 });
  const state = () =>
    page.evaluate(() => {
      const stage = document.querySelector('.stage').getBoundingClientRect();
      const header = document.querySelector('.site-header').getBoundingClientRect();
      const active = document.activeElement;
      const box = active?.getBoundingClientRect();
      return {
        y: Math.round(window.scrollY),
        stageTop: Math.round(stage.top),
        headerBottom: Math.round(header.bottom),
        focus: active?.id || active?.dataset?.id || active?.tagName,
        // At least half of the focused element (or of the room under the sticky header) shows.
        focusInView:
          !!box &&
          Math.min(box.bottom, window.innerHeight) - Math.max(box.top, header.bottom) >=
            Math.min(box.height, window.innerHeight - header.bottom) / 2,
      };
    });
  const stageAtTop = (s) => s.y === 0 && s.stageTop === s.headerBottom;

  await page.goto(base);
  await page.waitForFunction(() => document.body.dataset.app === 'ready');

  // Submit the search itself, without tabbing to a card.
  const search = page.locator('#q');
  const results = page.locator('#grid a.avatar-card:visible');
  const gallery = page.url();
  for (const query of ['adult', 'no-such-avatar']) {
    await search.fill(query);
    const count = await results.count();
    await search.press('Enter');
    check(size, `Enter stays in the gallery for "${query}"`, (query === 'adult' ? count > 1 : count === 0) && page.url() === gallery, { count, url: page.url() });
  }
  const query = 'female adult 01';
  await search.fill(query);
  await search.press('Enter');
  check(size, 'Enter opens the single search result', new URL(page.url()).searchParams.get('avatar') === 'Female_Adult_01', page.url());
  if (page.url() === gallery) throw new Error('Search did not open the viewer');
  await view('viewer');
  await loaded('Female_Adult_01');
  await page.goBack();
  await view('gallery');
  const value = await search.inputValue();
  const matches = await results.evaluateAll((cards) => cards.map((card) => card.dataset.id));
  check(size, 'back preserves the search and its result', value === query && matches.length === 1 && matches[0] === 'Female_Adult_01', { value, matches });
  await search.fill('');

  const id = await page.evaluate((wanted) => {
    const cards = [...document.querySelectorAll('#grid a.avatar-card')];
    const card = cards.find((a) => a.dataset.id === wanted) ?? cards.at(-1);
    // Not centred (which is where the page puts a card it scrolls to itself):
    // the card's top a little under the header.
    card.scrollIntoView({ block: 'start' });
    window.scrollBy(0, -30);
    return card.dataset.id;
  }, WANTED);
  await settle();
  await page.waitForTimeout(300);
  const left = (await state()).y;
  check(size, 'the gallery is scrolled before the card is opened', left > 300, { left });

  // Open the card: the stage is at the top, focus on the avatar's name.
  // (By its coordinates: a locator click would first scroll the whole card into view.)
  const spot = await page.evaluate((name) => {
    const box = document.querySelector(`#grid a.avatar-card[data-id="${name}"]`).getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + 40 };
  }, id);
  await page.mouse.click(spot.x, spot.y);
  await view('viewer');
  let s = await state();
  check(size, 'opening a card shows the stage at the top', stageAtTop(s), s);
  check(size, 'opening a card moves focus to the avatar name', s.focus === 'viewer-title', s);
  await loaded(id);

  // Previous, Next and a level change keep the scroll position.
  const down = await page.evaluate(() => {
    window.scrollTo(0, 200);
    return Math.round(window.scrollY);
  });
  const next = await page.evaluate(() => new URL(document.getElementById('next').href).searchParams.get('avatar'));
  await page.evaluate(() => document.getElementById('next').click());
  await loaded(next);
  await settle();
  s = await state();
  check(size, 'Next does not scroll', s.y === down, { ...s, down });
  const prev = await page.evaluate(() => new URL(document.getElementById('prev').href).searchParams.get('avatar'));
  await page.evaluate(() => document.getElementById('prev').click());
  await loaded(prev);
  await settle();
  s = await state();
  check(size, 'Previous does not scroll', s.y === down, { ...s, down });
  const changed = await page.evaluate(() => {
    const other = document.querySelector('#lods input:not(:checked)');
    other?.click();
    return !!other;
  });
  if (changed) {
    await page.waitForFunction(() => new URLSearchParams(window.location.search).has('lod'));
    await loaded(prev);
    await settle();
    s = await state();
    check(size, 'a level change does not scroll', s.y === down, { ...s, down });
  }

  // Back over Previous and Next to the gallery: where it was left, focus on the card.
  await page.goBack();
  await page.goBack();
  await page.goBack();
  await view('gallery');
  s = await state();
  check(size, 'back returns the gallery to the scroll position it was left at', Math.abs(s.y - left) <= 1, { ...s, left });
  check(size, 'back moves focus to the card that was opened, in view', s.focus === id && s.focusInView, s);

  // Forward: the stage is in view again; back once more: the same place.
  await page.goForward();
  await view('viewer');
  s = await state();
  check(size, 'forward returns the viewer to where it was left', s.y === down, { ...s, down });
  await page.goBack();
  await view('gallery');
  s = await state();
  check(size, 'back after forward returns to the same scroll position', Math.abs(s.y - left) <= 1, { ...s, left });

  // Scroll the gallery a little and leave it with the forward button at once
  // (no time for a delayed save); come back: the new position, focus still on
  // the card, which that position shows.
  let moved = await page.evaluate(() => {
    window.scrollBy(0, -60);
    return Math.round(window.scrollY);
  });
  await page.goForward();
  await view('viewer');
  await page.goBack();
  await view('gallery');
  s = await state();
  check(size, 'a position scrolled to just before going forward is the one back returns to', Math.abs(s.y - moved) <= 1, { ...s, moved });
  check(size, 'with focus on the card, which is in view', s.focus === id && s.focusInView, s);

  // The same with a large move: the card is far off screen, so it does not
  // take the focus (the next Tab would jump the page to it).
  moved = await page.evaluate(() => {
    window.scrollTo(0, 2000);
    return Math.round(window.scrollY);
  });
  await page.waitForTimeout(300);
  await page.goForward();
  await view('viewer');
  await page.goBack();
  await view('gallery');
  s = await state();
  check(size, 'a gallery scrolled far away comes back there', Math.abs(s.y - moved) <= 1, { ...s, moved });
  check(size, 'and the card, off screen, does not take the focus', s.focus === 'BODY', s);

  // Back on the card for the keyboard checks.
  await page.evaluate((name) => {
    const card = document.querySelector(`#grid a.avatar-card[data-id="${name}"]`);
    card.scrollIntoView({ block: 'center' });
    card.focus({ preventScroll: true });
  }, id);
  await settle();

  // Open with the keyboard, close with Escape: the card has focus and is in view.
  await page.keyboard.press('Enter');
  await view('viewer');
  s = await state();
  check(size, 'opening a card with Enter shows the stage at the top', stageAtTop(s) && s.focus === 'viewer-title', s);
  await page.keyboard.press('Escape');
  await view('gallery');
  s = await state();
  check(size, 'Escape lands on the card that was opened', s.focus === id && s.focusInView, s);

  // The "All avatars" button does the same.
  await page.keyboard.press('Enter');
  await view('viewer');
  await page.evaluate(() => document.getElementById('back').click());
  await view('gallery');
  s = await state();
  check(size, '"All avatars" lands on the card that was opened', s.focus === id && s.focusInView, s);

  // The history refuses to be written (Safari caps the writes): the card opens by a page load.
  await page.evaluate(() => {
    const refuse = () => {
      throw new DOMException('Too many calls', 'SecurityError');
    };
    history.pushState = refuse;
    history.replaceState = refuse;
  });
  await page.keyboard.press('Enter');
  const reloaded = await page
    .waitForFunction((name) => document.body.dataset.ready === name && typeof history.pushState === 'function' && !Object.hasOwn(history, 'pushState'), id, { timeout: 30_000 })
    .then(() => true, () => false);
  s = await state();
  check(size, 'a card opens by a page load when the history cannot be written', reloaded && new URL(page.url()).searchParams.get('avatar') === id && stageAtTop(s), { reloaded, url: page.url(), ...s });

  // Return to gallery from the reloaded viewer, then check Escape on gallery, Examples, and search box.
  await page.keyboard.press('Escape');
  await view('gallery');
  await page.keyboard.press('Escape');
  await settle();
  const galleryAfterEsc = await page.evaluate(() => document.body.dataset.view);
  check(size, 'Escape in the gallery keeps the gallery', galleryAfterEsc === 'gallery', { galleryAfterEsc });

  // Open the Examples view via its header link, then close with Escape: returns to gallery and restores focus.
  await page.evaluate(() => document.getElementById('examples-link').click());
  await view('examples');
  await page.keyboard.press('Escape');
  await view('gallery');
  const afterExamplesEsc = await page.evaluate(() => ({
    view: document.body.dataset.view,
    focus: document.activeElement?.id,
  }));
  const examplesEscHash = new URL(page.url()).hash;
  check(
    size,
    'Escape on the Examples page returns to the gallery and restores focus on the opener link',
    afterExamplesEsc.view === 'gallery' && examplesEscHash === '' && afterExamplesEsc.focus === 'examples-link',
    { ...afterExamplesEsc, hash: examplesEscHash },
  );

  await page.evaluate(() => document.getElementById('q').focus());
  await page.keyboard.press('Escape');
  await settle();
  const searchActive = await page.evaluate(() => document.activeElement?.id === 'q' && document.body.dataset.view === 'gallery');
  check(size, 'Escape inside the search box is left to the field', searchActive, { searchActive });

  // The site name, on the gallery itself: a Cmd or Ctrl click is the browser's
  // (a new tab) and leaves the page where it is; a plain click goes to the top
  // of the gallery, with focus on its heading.
  const scrolled = await page.evaluate(() => {
    window.scrollTo(0, 600);
    return Math.round(window.scrollY);
  });
  // (By its coordinates: a locator click scrolls the page itself on the way to a sticky link.)
  const name = await page.locator('#home-link').boundingBox();
  const clickName = () => page.mouse.click(name.x + name.width / 2, name.y + name.height / 2);
  const tab = context.waitForEvent('page', { timeout: 3000 }).catch(() => null);
  await page.keyboard.down('ControlOrMeta');
  await clickName();
  await page.keyboard.up('ControlOrMeta');
  await (await tab)?.close();
  await settle();
  s = await state();
  check(size, 'a Cmd or Ctrl click on the site name does not scroll the gallery', scrolled > 300 && s.y === scrolled && s.focus !== 'gallery-title', { ...s, scrolled });
  await clickName();
  await settle();
  s = await state();
  const shown = await page.evaluate(() => document.body.dataset.view);
  check(size, 'a click on the site name in the gallery scrolls to the top and focuses the heading', shown === 'gallery' && s.y === 0 && s.focus === 'gallery-title', { ...s, shown });

  await context.close();
}

try {
  if (!base) {
    const { createServer } = await import('vite');
    server = await createServer({ configFile: join(ROOT, 'demo', 'vite.config.js'), server: { port: 0 }, logLevel: 'warn' });
    await server.listen();
    base = server.resolvedUrls.local[0];
  }
  browser =
    ENGINE === 'webkit'
      ? await webkit.launch({ headless: true })
      : await chromium.launch({
          headless: true,
          // The GPU on macOS, SwiftShader elsewhere (a CI runner has no GPU); DEMO_GL picks another.
          args: browserArgs(),
          ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
        });
  for (const size of SIZES) await run(size);
} catch (err) {
  console.error(err);
  failed = true;
} finally {
  await browser?.close();
  await server?.close();
}
console.log(failed ? 'OPEN AND SCROLL CHECK FAILED' : 'Open and scroll check passed');
process.exit(failed ? 1 : 0);
