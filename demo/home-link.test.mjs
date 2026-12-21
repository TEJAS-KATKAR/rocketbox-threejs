// node --test demo/home-link.test.mjs
//
// The site name is a link back to the gallery. On the gallery itself it must
// scroll to the top and focus the heading, like the Examples links do.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const source = readFileSync(join(import.meta.dirname, 'main.js'), 'utf8');

function homeLinkHandler() {
  const start = source.indexOf("for (const id of ['home-link', 'back', 'examples-back'])");
  assert.ok(start >= 0, 'the gallery link handler was not found');
  const end = source.indexOf("  }\n  // The Examples links", start);
  assert.ok(end > start, 'the gallery link handler was not found');
  return source.slice(start, end);
}

test('the site name scrolls to the top and focuses the gallery heading when already on the gallery', () => {
  const handler = homeLinkHandler();
  assert.match(handler, /window\.scrollTo\(0, 0\);/);
  assert.match(handler, /\$\('gallery-title'\)\.focus\(\{ preventScroll: true \}\);/);
  assert.match(handler, /if \(document\.body\.dataset\.view !== 'gallery'\)/);
});
