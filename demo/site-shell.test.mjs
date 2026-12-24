// node --test demo/site-shell.test.mjs
//
// The site shell around the demo: the favicon, the 404 page, and each live
// example's way back to the demo and its source. Reads files only.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const here = import.meta.dirname;
const read = (...parts) => readFileSync(join(here, ...parts), 'utf8');

const EXAMPLES = ['plain-html', 'vite-library', 'react-three-fiber', 'face-tracking', 'react-avatar-table'];

test('the demo has an SVG favicon from the brand mark, copied to the site root', () => {
  const favicon = read('favicon.svg');
  assert.match(favicon, /<svg[^>]*viewBox="0 0 24 24"/);
  assert.match(favicon, /<circle cx="12" cy="6" r="3\.2"\/>/); // the header brand mark
  assert.match(read('index.html'), /<link rel="icon" href="\.\/favicon\.svg" type="image\/svg\+xml" \/>/);
  // A stable path, so the examples and the 404 page can name it.
  assert.match(read('vite.config.js'), /'favicon\.svg', '404\.html'/);
});

test('the 404 page is in the site look and links to the gallery and the examples', () => {
  const page = read('404.html');
  assert.match(page, /<title>Page not found · rocketbox-threejs<\/title>/);
  assert.match(page, /<main>/);
  assert.match(page, /<h1>Page not found<\/h1>/);
  assert.match(page, /href="\/rocketbox-threejs\/favicon\.svg"/);
  assert.match(page, /href="\/rocketbox-threejs\/">Avatar gallery</);
  assert.match(page, /href="\/rocketbox-threejs\/#examples">Examples</);
});

for (const name of EXAMPLES) {
  test(`${name}: a description, the favicon, and a link back to the demo and its source`, () => {
    const index = read('..', 'examples', name, 'index.html');
    assert.match(index, /<meta name="description" content="[^"]+" \/>/);
    assert.match(index, /<link rel="icon" href="\.\.\/\.\.\/favicon\.svg" type="image\/svg\+xml" \/>/);
    // The React examples render their panel; the rest carry it in the page.
    const panel = name === 'react-three-fiber' ? read('..', 'examples', name, 'src', 'App.jsx')
      : name === 'react-avatar-table' ? read('..', 'examples', name, 'src', 'App.tsx')
      : index;
    assert.match(panel, /href="https:\/\/ch-bas\.github\.io\/rocketbox-threejs\/">rocketbox-threejs demo</);
    assert.ok(panel.includes(`https://github.com/ch-bas/rocketbox-threejs/tree/main/examples/${name}`), 'no source link');
    if (name !== 'react-avatar-table') {
      assert.match(panel, /<main[\s>]/);
      assert.match(panel, /<h1>/);
    }
  });
}

test('react-avatar-table: small screens hide only the FrontFamily note, not the way back', () => {
  const styles = read('..', 'examples', 'react-avatar-table', 'src', 'styles.css');
  assert.match(styles, /\.credit-note \{\s*display: none;/);
  assert.doesNotMatch(styles, /\.credit \{\s*display: none;/);
  const panel = read('..', 'examples', 'react-avatar-table', 'src', 'App.tsx');
  assert.match(panel, /className="credit-note"/);
});

test('face-tracking: the way back sits above the live shape list, so it stays still', () => {
  const index = read('..', 'examples', 'face-tracking', 'index.html');
  assert.ok(index.indexOf('class="back"') < index.indexOf('id="shapes"'));
});

test('the demo pins GoatCounter with SRI and a CSP that allows only what it needs', () => {
  const html = read('index.html');
  const csp = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)" \/>/);
  assert.ok(csp, 'no Content-Security-Policy meta tag');
  const directives = Object.fromEntries(
    csp[1].split('; ').map((part) => {
      const [name, ...values] = part.split(' ');
      // A set of whole source expressions: each is matched exactly, never as part of a longer one.
      return [name, new Set(values)];
    }),
  );
  assert.deepEqual([...directives['default-src']], ["'self'"]);
  assert.ok(directives['script-src'].has("'self'"));
  assert.ok(directives['script-src'].has('https://gc.zgo.at'));
  assert.ok(directives['script-src'].has("'wasm-unsafe-eval'"));
  assert.ok(directives['connect-src'].has('https://rocketbox-three.goatcounter.com'));
  assert.ok(directives['img-src'].has('blob:'));
  // count.v5.js sends an image request when sendBeacon refuses.
  assert.ok(directives['img-src'].has('https://rocketbox-three.goatcounter.com'));
  // The inline script's hash is in script-src, so no 'unsafe-inline' is needed.
  const inline = html.match(/<script>([\s\S]*?)<\/script\s*>/i);
  assert.ok(inline, 'no inline script');
  const hash = createHash('sha256').update(inline[1], 'utf8').digest('base64');
  assert.ok(directives['script-src'].has(`'sha256-${hash}'`), 'the CSP hash does not match the inline script');
  assert.ok(!directives['script-src'].has("'unsafe-inline'"));
  assert.doesNotMatch(html, /count\.js/);
  const counter = html.match(/<script data-goatcounter="https:\/\/rocketbox-three\.goatcounter\.com\/count"[^>]*><\/script>/);
  assert.ok(counter, 'no GoatCounter script tag');
  assert.match(counter[0], /src="https:\/\/gc\.zgo\.at\/count\.v5\.js"/);
  assert.match(counter[0], /crossorigin="anonymous"/);
  assert.match(counter[0], /integrity="sha384-atnOLvQb9t\+jTSipvd75X2yginT4PjVbqDdlJAmxMm\+wYElFmeR6EmLP5bYeoRVQ"/);
});

test('a script that adds a style tag to the page runs it without the CSP', () => {
  // style-src 'self' refuses page.addStyleTag's inline sheet.
  for (const file of readdirSync(here).filter((name) => name.endsWith('.mjs'))) {
    const source = read(file);
    if (/\.add(Style|Script)Tag\(/.test(source)) assert.match(source, /bypassCSP: true/, file);
  }
});

test('the footer names the visit counting and its switch sets skipgc', () => {
  const html = read('index.html');
  assert.match(html, /Visits are counted without cookies/);
  assert.match(html, /href="https:\/\/github\.com\/ch-bas\/rocketbox-threejs\/blob\/main\/README\.md#privacy"/);
  assert.match(html, /<input type="checkbox" id="count-toggle" \/> Don't count me/);
  assert.match(html, /localStorage\.setItem\('skipgc', 't'\)/);
  assert.match(html, /localStorage\.removeItem\('skipgc'\)/);
});
