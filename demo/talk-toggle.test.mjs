// node --test demo/talk-toggle.test.mjs
//
// The Talk control is a toggle: its accessible name must stay "Talk" while
// aria-pressed carries the state, like the other toggles in the viewer. Reads
// files only, in the style of site-shell.test.mjs.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const here = import.meta.dirname;
const read = (...parts) => readFileSync(join(here, ...parts), 'utf8');

const TALK_BUTTON = /<button[^>]*id="talk"[^>]*aria-pressed="false"[^>]*>Talk<\/button>/;
const TALK_PRESSED = /\$\('talk'\)\.setAttribute\('aria-pressed', String\(talking\)\)/;
const LABEL_REWRITE = /\$\('talk'\)\.(?:textContent|innerText|innerHTML)\s*=/;

function talkToggleBody() {
  const source = read('viewer.js');
  const fn = source.match(/function setTalking\(on\)\s*\{([\s\S]*?)\n {2}\}/);
  assert.ok(fn, 'setTalking() not found in viewer.js');
  return fn[1];
}

test('Talk is declared as a toggle with a stable accessible name', () => {
  assert.match(read('index.html'), TALK_BUTTON);
});

test('setTalking changes only aria-pressed, not the accessible name', () => {
  const body = talkToggleBody();
  assert.match(body, TALK_PRESSED);
  assert.doesNotMatch(body, LABEL_REWRITE, 'the toggle must not rename itself to "Stop talking"');
});

test('pressed styling is driven by aria-pressed like the other toggles', () => {
  assert.match(read('style.css'), /\.btn-toggle\[aria-pressed="true"\]/);
});
