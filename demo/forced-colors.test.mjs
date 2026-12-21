// node --test demo/forced-colors.test.mjs
//
// Under forced colours, background images are dropped. The selects draw their
// arrow with gradients, so they need their native arrow back.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const styles = readFileSync(join(import.meta.dirname, 'style.css'), 'utf8');

test('selects keep their native arrow under forced colours', () => {
  const block = styles.match(/@media \(forced-colors: active\) \{([\s\S]*?)\n\}/);
  assert.ok(block, 'the forced-colors block was not found');
  assert.match(block[1], /(?:^|\n)\s*select\s*\{[^}]*appearance:\s*auto;/);
});
