// node --test avatar-viewer.test.mjs   (or: npm test)

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const root = import.meta.dirname;
const noop = () => {};
const row = { id: 'Male_Adult_01', name: 'Male Adult 01' };
const other = { id: 'Female_Adult_01', name: 'Female Adult 01' };
const ERROR = 'Could not load Male Adult 01 (mid): Failed to fetch';

const props = (error) => ({ row, prev: other, next: other, error, onEngine: noop, onRetry: noop, onStep: noop });

let server;
let AvatarViewer;
let focusAfterRetry;

before(async () => {
  server = await createServer({
    root,
    configFile: join(root, 'vite.config.js'),
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  });
  ({ AvatarViewer, focusAfterRetry } = await server.ssrLoadModule('/src/AvatarViewer.tsx'));
});

after(async () => {
  await server?.close();
});

test('a failed load shows the error with a Retry button after the Next button', () => {
  // Regression for #288: the error line had no way to load the same avatar again.
  const html = renderToStaticMarkup(createElement(AvatarViewer, props(ERROR)));
  const line = html.match(/<div class="error">[\s\S]*?<\/div>/);
  assert.ok(line, 'no error line');
  assert.match(line[0], /<span role="alert">Could not load Male Adult 01 \(mid\): Failed to fetch<\/span>/);
  const button = line[0].match(/<button\b[^>]*>Retry<\/button>/);
  assert.ok(button, 'no Retry button in the error line');
  // A native button without tabindex or disabled: Tab reaches it, Enter presses it.
  assert.match(button[0], /\stype="button"/);
  assert.doesNotMatch(button[0], /\s(tabindex|disabled)\b/);
  // It follows the Next button in the page, so it is the Tab stop after it.
  assert.ok(html.indexOf('id="next"') < html.indexOf(line[0]), 'the error line is before the Next button');
});

test('without an error there is no error line and no Retry button', () => {
  const html = renderToStaticMarkup(createElement(AvatarViewer, props(null)));
  assert.doesNotMatch(html, /class="error"/);
  assert.doesNotMatch(html, /Retry/);
});

test('pressing Retry moves the focus to the Next button, or to the 3D view', () => {
  // The error line is removed while the retry runs, and the Retry button with
  // it: without this the focus fell back to the page body.
  const stop = (name, log, disabled = false) => ({ disabled, focus: () => log.push(name) });

  let log = [];
  focusAfterRetry(stop('next', log), stop('canvas', log));
  assert.deepEqual(log, ['next']);

  // One avatar in the list: the Next button is disabled and cannot take the focus.
  log = [];
  focusAfterRetry(stop('next', log, true), stop('canvas', log));
  assert.deepEqual(log, ['canvas']);

  log = [];
  focusAfterRetry(null, stop('canvas', log));
  assert.deepEqual(log, ['canvas']);
  assert.doesNotThrow(() => focusAfterRetry(null, null));

  // The Retry button's handler moves the focus, then asks for the load; the
  // Next button and the canvas are the two elements it is given.
  const source = readFileSync(join(root, 'src', 'AvatarViewer.tsx'), 'utf8');
  const retry = source.match(/<button\b[^>]*?onClick=\{\(\) => \{([\s\S]*?)\}\}\s*>\s*Retry\s*<\/button>/);
  assert.ok(retry, 'the Retry button has no handler of its own');
  assert.match(retry[1], /focusAfterRetry\(nextRef\.current, canvasRef\.current\);\s*onRetry\(\);/);
  assert.match(source, /<button\s+ref=\{nextRef\}[^>]*?\sid="next"/);
  assert.match(source, /<canvas\s+ref=\{canvasRef\}/);
});
