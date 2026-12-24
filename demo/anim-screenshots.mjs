// Frame strips of the animation clips in the demo, saved to docs/phase3/:
// each strip is a few frames of one clip side by side, taken headless from
// the viewer with the clip frozen at each time (`?anim=<clip>&animTime=<s>`).
//
//   node demo/anim-screenshots.mjs            starts Vite on a free port itself
//   DEMO_URL=http://localhost:5173/ node demo/anim-screenshots.mjs
//
// Needs out/ (avatars) and out/animations/ (node pipeline/build-anims.mjs).

import { mkdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { createServer } from 'vite';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = join(ROOT, 'docs', 'phase3');

// [file, frames as [avatar, clip, seconds, view]]
const STRIPS = [
  ['walk-female', [0, 0.2, 0.4, 0.6, 0.8, 1.0].map((t) => ['Female_Adult_01', 'walk', t, 'side'])],
  ['sit-down-chair-male', [0, 1.0, 1.6, 2.0, 2.4, 2.9].map((t) => ['Male_Adult_01', 'sit_down_chair', t, 'side'])],
  ['wave-child', [0.4, 0.9, 1.4, 1.9, 2.4].map((t) => ['Female_Child_01', 'wave', t, 'front'])],
  ['phone-talk-male', [1, 4, 8, 12, 16].map((t) => ['Male_Adult_02', 'phone_talk', t, 'front'])],
  // one pose on five bodies: woman, man, child, the 53-bone and the 64-bone rig
  ['sit-chair-idle-bodies', ['Female_Adult_01', 'Male_Adult_01', 'Male_Child_01', 'Female_Adult_16', 'Police_Female_01'].map((a) => [a, 'sit_chair_idle', 2, 'side'])],
  ['walk-bodies', ['Female_Adult_01', 'Male_Adult_01', 'Female_Child_01', 'Female_Adult_16', 'Police_Female_01'].map((a) => [a, 'walk', 0.3, 'front'])],
];
const FRAME_W = { front: 300, side: 380 };
const FRAME_H = 440;

let server = null;
let base = process.env.DEMO_URL;
if (!base) {
  server = await createServer({ configFile: join(ROOT, 'demo', 'vite.config.js'), server: { port: 0 }, logLevel: 'warn' });
  await server.listen();
  base = server.resolvedUrls.local[0];
}

const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'],
});
try {
  // Without the page's CSP: its style-src refuses the style tag added below.
  const page = await browser.newPage({ viewport: { width: 1100, height: 760 }, bypassCSP: true });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  mkdirSync(SHOTS, { recursive: true });
  for (const [name, frames] of STRIPS) {
    const tiles = [];
    for (const [avatar, clip, t, view] of frames) {
      await page.goto(`${base}?shot&avatar=${avatar}&lod=mid&anim=${clip}&animTime=${t}&view=${view}`);
      await page.waitForFunction((n) => document.body.dataset.ready === n, avatar, { timeout: 60_000 });
      await page.addStyleTag({ content: '.stage-bar { display: none !important; }' });
      await page.waitForTimeout(250);
      const shot = await page.locator('#scene').screenshot();
      const meta = await sharp(shot).metadata();
      // the middle of the stage, where the avatar stands
      const h = meta.height;
      const fw = FRAME_W[view];
      const w = Math.round((h * fw) / FRAME_H);
      const tile = await sharp(shot)
        .extract({ left: Math.max(0, Math.round((meta.width - w) / 2)), top: 0, width: Math.min(w, meta.width), height: h })
        .resize(fw, FRAME_H)
        .toBuffer();
      tiles.push({ tile, fw });
    }
    const file = join(SHOTS, `${name}.jpg`);
    let left = 0;
    const placed = tiles.map(({ tile, fw }) => ({ input: tile, left: (left += fw) - fw, top: 0 }));
    await sharp({ create: { width: left, height: FRAME_H, channels: 3, background: '#23272c' } })
      .composite(placed)
      .jpeg({ quality: 78, mozjpeg: true })
      .toFile(file);
    console.log(`${file.slice(ROOT.length + 1)}  ${(statSync(file).size / 1024).toFixed(0)} KB`);
  }
} finally {
  await browser.close();
  await server?.close();
}
