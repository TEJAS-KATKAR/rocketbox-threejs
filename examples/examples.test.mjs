// node --test examples/examples.test.mjs
//
// The three Vite examples must run from a fresh clone (`npm install && npm
// run dev`, with rocketbox-threejs from npm), and must still build on the
// repository's loader for the site (`--mode source`).
// Reads files and stages temporary copies of the plain examples.
// No install or network access is required.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { stagePlainExamples } from '../scripts/stage-plain-examples.mjs';

const here = import.meta.dirname;
const VITE_EXAMPLES = ['vite-library', 'react-three-fiber', 'react-avatar-table'];
const read = (...parts) => readFileSync(join(here, ...parts), 'utf8');

for (const name of VITE_EXAMPLES) {
  const pkg = JSON.parse(read(name, 'package.json'));
  const lock = JSON.parse(read(name, 'package-lock.json'));
  const wanted = pkg.dependencies['rocketbox-threejs'];

  test(`${name}: depends on a published rocketbox-threejs, not on a folder`, () => {
    assert.match(wanted, /^\d+\.\d+\.\d+$/, `package.json asks for "${wanted}"`);
  });

  test(`${name}: the lockfile installs that version from the npm registry`, () => {
    assert.equal(lock.packages[''].dependencies['rocketbox-threejs'], wanted);
    const entry = lock.packages['node_modules/rocketbox-threejs'];
    assert.ok(entry, 'no node_modules/rocketbox-threejs entry');
    assert.equal(entry.link, undefined, 'the lockfile links a folder');
    assert.equal(entry.version, wanted);
    assert.match(entry.resolved, /^https:\/\/registry\.npmjs\.org\/rocketbox-threejs\//);
    const folders = Object.keys(lock.packages).filter((key) => key !== '' && !key.startsWith('node_modules/'));
    assert.deepEqual(folders, [], 'the lockfile names folders outside node_modules');
  });

  test(`${name}: source mode points rocketbox-threejs at src/lib/index.ts`, async () => {
    assert.equal(pkg.scripts['dev:source'], 'vite --mode source');
    assert.match(pkg.scripts['build:source'], /vite build --mode source$/);
    const config = read(name, 'vite.config.js');
    assert.match(config, /mode !== 'source'/);
    assert.match(config, /'\.\.\/\.\.\/src\/lib\/index\.ts'/);
    // the file the alias names exists
    read('..', 'src', 'lib', 'index.ts');
  });
}

// The "## Versions" section of a README, the versions it names, by package.
// "React 19.3.1" is react; "React Three Fiber" and "React DOM" are not.
const README_VERSIONS = [
  ['vite', /\bVite (\d+\.\d+\.\d+)/g],
  ['react', /\bReact (\d+\.\d+\.\d+)/g],
  ['three', /\bthree\.js (\d+\.\d+\.\d+)/g],
  ['@vitejs/plugin-react', /`@vitejs\/plugin-react` (\d+\.\d+\.\d+)/g],
];
const readmeVersions = (...parts) => {
  const section = read(...parts).match(/^## Versions\r?\n([\s\S]*?)(?=^## |(?![\s\S]))/m);
  if (!section) return null;
  return README_VERSIONS.flatMap(([name, pattern]) =>
    [...section[1].matchAll(pattern)].map((match) => [name, match[1]]),
  );
};
const pinned = (name) => {
  const pkg = JSON.parse(read(name, 'package.json'));
  return { ...pkg.dependencies, ...pkg.devDependencies };
};

// Dependabot bumps package.json and the lockfile, not the README.
for (const name of VITE_EXAMPLES) {
  test(`${name}: the README's Versions section names the versions package.json pins`, () => {
    const named = readmeVersions(name, 'README.md');
    if (named === null) return; // no Versions section
    assert.ok(named.length > 0, 'no versions found in its Versions section');
    for (const [dependency, version] of named) {
      assert.equal(version, pinned(name)[dependency], `README.md names ${dependency} ${version}`);
    }
  });
}

test('examples/README.md names the versions the Vite examples pin', () => {
  const named = readmeVersions('README.md');
  assert.ok(named?.length > 0, 'no versions found in its Versions section');
  for (const [dependency, version] of named) {
    for (const name of VITE_EXAMPLES) {
      const wanted = pinned(name)[dependency];
      if (wanted !== undefined) assert.equal(version, wanted, `README.md names ${dependency} ${version}, ${name} pins ${wanted}`);
    }
  }
});

test('the Pages workflow builds every Vite example in source mode', () => {
  const workflow = read('..', '.github', 'workflows', 'pages.yml');
  const loop = workflow.match(/for name in ([a-z -]+); do\n\s+\(\n\s+cd "examples\/\$name"\n[\s\S]*?\n\s+\)\n/);
  assert.ok(loop, 'the loop over the Vite examples was not found');
  assert.deepEqual(loop[1].split(' ').sort(), [...VITE_EXAMPLES].sort());
  assert.match(loop[0], /npx vite build [^\n]*--mode source/);
});

test('Pages copies start at the site root; local copies and explicit overrides are unchanged', () => {
  const workflow = read('..', '.github', 'workflows', 'pages.yml');
  assert.match(workflow, /paths:\n(?:[ \t]+- [^\n]+\n)*[ \t]+- 'scripts\/stage-plain-examples\.mjs'/);
  assert.match(workflow, /node scripts\/stage-plain-examples\.mjs dist/);
  const root = mkdtempSync(join(tmpdir(), 'rocketbox-pages-'));
  try {
    for (const name of ['plain-html', 'face-tracking']) {
      cpSync(join(here, name), join(root, 'dist', 'examples', name), { recursive: true });
    }
    stagePlainExamples(join(root, 'dist'));

    const base = (file, search) => {
      const declaration = readFileSync(file, 'utf8').match(/^\s*const AVATAR_BASE = (.+);$/m);
      assert.ok(declaration, `no AVATAR_BASE declaration in ${file}`);
      return runInNewContext(declaration[1], { URLSearchParams, location: { search } });
    };
    for (const example of ['plain-html/index.html', 'face-tracking/main.js']) {
      const deployed = `dist/examples/${example}`;
      assert.equal(base(join(root, deployed), ''), '../../', example);
      assert.equal(base(join(here, example), ''), './avatars/', example);
      assert.equal(base(join(root, deployed), '?base=custom%2F'), 'custom/', example);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the staging CLI runs from a symlinked checkout path', () => {
  const root = mkdtempSync(join(tmpdir(), 'rocketbox-pages-'));
  try {
    for (const name of ['plain-html', 'face-tracking']) {
      cpSync(join(here, name), join(root, 'dist', 'examples', name), { recursive: true });
    }
    const checkout = join(root, 'checkout');
    symlinkSync(join(here, '..'), checkout, 'junction');
    execFileSync(process.execPath, [join(checkout, 'scripts', 'stage-plain-examples.mjs'), join(root, 'dist')]);
    for (const example of ['plain-html/index.html', 'face-tracking/main.js']) {
      assert.match(readFileSync(join(root, 'dist', 'examples', example), 'utf8'), /\?\? '\.\.\/\.\.\/';/);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('staging rejects a missing or duplicate default before writing either file', () => {
  const root = mkdtempSync(join(tmpdir(), 'rocketbox-pages-'));
  try {
    for (const name of ['plain-html', 'face-tracking']) {
      cpSync(join(here, name), join(root, 'examples', name), { recursive: true });
    }
    const plain = join(root, 'examples', 'plain-html', 'index.html');
    const face = join(root, 'examples', 'face-tracking', 'main.js');
    const original = readFileSync(face, 'utf8');
    const declaration = original.match(/^const AVATAR_BASE = .+;$/m)[0];
    for (const broken of [original.replace(declaration, ''), `${original}\n${declaration}\n`]) {
      writeFileSync(face, broken);
      assert.throws(() => stagePlainExamples(root), /face-tracking.*exactly one/);
      assert.equal(readFileSync(plain, 'utf8'), read('plain-html', 'index.html'));
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('CI runs this file and builds every Vite example both ways', () => {
  const ci = read('..', '.github', 'workflows', 'ci.yml');
  assert.match(ci, /node --test examples\/examples\.test\.mjs/);
  const matrix = ci.match(/example: \[([a-z, -]+)\]/);
  assert.ok(matrix, 'no matrix over the examples');
  assert.deepEqual(matrix[1].split(', ').sort(), [...VITE_EXAMPLES].sort());
  assert.match(ci, /working-directory: examples\/\$\{\{ matrix\.example \}\}/);
  for (const command of ['npm ci --no-audit --no-fund', 'npm run build', 'npm run build:source']) {
    assert.match(ci, new RegExp(`run: ${command}\n`), `CI does not run "${command}"`);
  }
  // the name branch protection requires
  assert.match(ci, /name: Library \(typecheck, test, build\)\n/);
});

test('vite-library: ?renderer=webgpu switches to WebGPURenderer, the WebGL path stays as it was', () => {
  const main = read('vite-library', 'main.js');
  // three/webgpu only when asked for, so the WebGL page does not download it
  assert.match(main, /RENDERER === 'webgpu' \|\| RENDERER === 'webgpu-webgl'\n\s+\? await import\('three\/webgpu'\)\.then\(/);
  assert.doesNotMatch(main, /^import .* from 'three\/webgpu';$/m);
  assert.match(main, /new GPU\.WebGPURenderer\(\{ antialias: true, forceWebGL: RENDERER === 'webgpu-webgl' \}\)/);
  assert.match(main, /: new THREE\.WebGLRenderer\(\{ antialias: true \}\);/);
  assert.match(main, /await renderer\.init\(\)\.catch\(/);
  // each renderer's own PMREMGenerator
  assert.match(main, /GPU \? new GPU\.PMREMGenerator\(renderer\) : new THREE\.PMREMGenerator\(renderer\)/);
  // the smoke test reads which renderer drew
  assert.match(main, /renderer: RENDERER_NAME/);
});

test('CI runs the renderer smoke test on the vite-library build', () => {
  const ci = read('..', '.github', 'workflows', 'ci.yml');
  const smoke = read('vite-library', 'smoke-test.mjs');
  for (const mode of ['webgl', 'webgpu', 'webgpu-webgl']) assert.ok(smoke.includes(`'${mode}'`), `the smoke test skips ${mode}`);
  const step = ci.match(
    /- name: Renderer smoke test \(WebGLRenderer, WebGPURenderer\)\n\s+if: matrix\.example == 'vite-library'\n\s+timeout-minutes: \d+\n\s+run: node smoke-test\.mjs --no-webgpu\n/,
  );
  assert.ok(step, 'no smoke test step for vite-library');
  // after the source build, which the smoke test serves
  assert.ok(ci.indexOf(step[0]) > ci.indexOf('run: npm run build:source\n'));
  assert.match(ci, /npx playwright install chromium --only-shell/);
  // the root install it needs is cached with the example's
  assert.match(ci, /cache-dependency-path: \|\n\s+examples\/\$\{\{ matrix\.example \}\}\/package-lock\.json\n\s+package-lock\.json\n/);
});

test('Dependabot watches the three examples and leaves the rocketbox-threejs pin alone', () => {
  const dependabot = read('..', '.github', 'dependabot.yml');
  assert.doesNotMatch(dependabot, /file:\.\.\/\.\.\/src/);
  for (const name of VITE_EXAMPLES) {
    const entry = dependabot.split('- package-ecosystem:').find((block) => block.includes(`directory: /examples/${name}\n`));
    assert.ok(entry, `no entry for examples/${name}`);
    assert.match(entry, /ignore:\n(\s+#[^\n]*\n)*\s+- dependency-name: rocketbox-threejs\n/, `examples/${name} does not ignore rocketbox-threejs`);
  }
});

test('Dependabot watches every example with a lockfile', () => {
  const dependabot = read('..', '.github', 'dependabot.yml');
  const withLockfile = readdirSync(here, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(here, entry.name, 'package-lock.json')))
    .map((entry) => entry.name);
  assert.ok(withLockfile.length > 0, 'no example with a lockfile was found');
  for (const name of withLockfile) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.match(
      dependabot,
      new RegExp(`^\\s*directory:\\s*["']?/examples/${escaped}["']?\\s*$`, 'm'),
      `no Dependabot entry for examples/${name}`,
    );
  }
});

test('CONTRIBUTING says how to move the examples to a new release', () => {
  const contributing = read('..', 'CONTRIBUTING.md');
  assert.match(contributing, /npm install rocketbox-threejs@<version> --save-exact/);
  for (const name of VITE_EXAMPLES) assert.ok(contributing.includes(`examples/${name}`), `examples/${name} is not named`);
});

test('react-three-fiber: landscape framing is unchanged, portrait pulls back', async () => {
  const { CAMERA_POSITION, CAMERA_TARGET, cameraDistanceForAspect, cameraPositionForAspect } = await import(
    './react-three-fiber/src/framing.js'
  );
  // 1440 x 900 looks as it did before.
  assert.deepEqual(cameraPositionForAspect(1440 / 900), CAMERA_POSITION);
  // 390 x 844: far enough back that the outer people (x = +/-0.85, with
  // A-pose hands reaching about 1.4 m from the centre) fit across the
  // horizontal field of view, on the same line from the target.
  const portrait = cameraPositionForAspect(390 / 844);
  const distance = Math.hypot(...portrait.map((value, i) => value - CAMERA_TARGET[i]));
  const halfWidthAtTarget = distance * Math.tan(((35 / 2) * Math.PI) / 180) * (390 / 844);
  assert.ok(halfWidthAtTarget >= 1.5, `half width ${halfWidthAtTarget} crops the outer people`);
  assert.ok(portrait[2] > CAMERA_POSITION[2], 'the camera did not pull back');
  // A square window needs a smaller pull-back than a portrait phone.
  assert.ok(cameraPositionForAspect(1)[2] < portrait[2]);
  assert.deepEqual(cameraPositionForAspect(Number.NaN), CAMERA_POSITION);
  // Rotating that phone to landscape scales an orbited camera's distance
  // back by the framing change, instead of keeping the portrait distance.
  assert.ok(cameraDistanceForAspect(844 / 390) < cameraDistanceForAspect(390 / 844));
  assert.equal(cameraDistanceForAspect(844 / 390), cameraDistanceForAspect(1440 / 900));
});

test('react-three-fiber: a failed load names the URL tried and the ?base= shortcut', async () => {
  const { loadFailureLine } = await import('./react-three-fiber/src/framing.js');
  assert.equal(loadFailureLine([]), null);
  const line = loadFailureLine(['./avatars/Female_Adult_01.mid.glb', './avatars/Male_Adult_01.mid.glb']);
  assert.match(line, /\.\/avatars\/Female_Adult_01\.mid\.glb/);
  assert.match(line, /\.\/avatars\/Male_Adult_01\.mid\.glb/);
  assert.match(line, /\?base=https:\/\/ch-bas\.github\.io\/rocketbox-threejs\//);
  // With a ?base= already in the page URL, the hint is to check it.
  const withBase = loadFailureLine(['https://example.test/Female_Adult_01.mid.glb'], true);
  assert.match(withBase, /Check the address/);
  assert.doesNotMatch(withBase, /Add \?base=/);
});

test('face-tracking: both privacy notes name every host the camera start contacts', () => {
  // Regression for #97: MediaPipe itself sends a usage log to
  // odml.pa.googleapis.com, and both notes listed only the two downloads.
  const page = read('face-tracking', 'index.html').match(/<p id="privacy">([\s\S]*?)<\/p>/)[1];
  const readme = read('face-tracking', 'README.md').match(/^## Privacy\n([\s\S]*?)^## /m)[1];
  for (const note of [page, readme]) {
    assert.match(note, /jsDelivr/);
    assert.match(note, /Google's storage/);
    assert.match(note, /usage log[\s\S]*odml\.pa\.googleapis\.com/);
  }
  // What the log held was read with one version of the library: look again when it changes.
  const version = read('face-tracking', 'main.js').match(/MEDIAPIPE_VERSION = '([^']+)'/)[1];
  assert.ok(readme.includes(`\`${version}\``), `the README does not say what MediaPipe ${version} sends`);
});

test('the plain examples join ?base= URLs like joinAssetUrl: query wins over the file name', () => {
  // Regression for #241: building the URL by hand put a ?v=2 query between the folder and the file.
  for (const example of ['plain-html/index.html', 'face-tracking/main.js']) {
    const source = read(...example.split('/'));
    const fn = source.match(/function joinAssetUrl\([\s\S]*?\n\s*}/);
    assert.ok(fn, `no joinAssetUrl helper in ${example}`);
    const call = runInNewContext(`${fn[0]}; joinAssetUrl`, {});
    assert.equal(call('https://example.org/avatars/?v=2', 'a.glb'), 'https://example.org/avatars/a.glb?v=2');
    assert.equal(call('https://example.org/avatars', 'a.glb'), 'https://example.org/avatars/a.glb');
    assert.equal(call('./avatars/', 'a.glb'), './avatars/a.glb');
    assert.equal(call('./avatars', 'a.glb'), './avatars/a.glb');
    assert.equal(call('https://example.org/avatars/#frag', 'a.glb'), 'https://example.org/avatars/a.glb#frag');
  }
});

// Node imports the example's TypeScript source directly, which needs type
// stripping: on by default from Node 22.18.
test('react-avatar-table: search matches word prefixes in both the table and the palette', { skip: !process.features.typescript && 'needs Node 22.18 or later' }, async () => {
  // Regression for #299: hay.includes("male") matched "female".
  const { EVERYDAY, filterAvatars } = await import('./react-avatar-table/src/avatars.ts');
  const catalog = JSON.parse(read('..', 'pipeline', 'avatars.json')).avatars;
  const rows = catalog.map((a) => ({
    id: a.id,
    name: a.id.replace(/_/g, ' '),
    gender: a.gender === 'female' || a.gender === 'male' ? a.gender : null,
    age: a.age ?? 'adult',
    profession: a.profession ?? EVERYDAY,
  }));

  const male = filterAvatars(rows, 'male');
  assert.equal(male.length, 74);
  assert.ok(male.every((r) => r.gender === 'male'));

  const female = filterAvatars(rows, 'female');
  assert.equal(female.length, 41);
  assert.ok(female.every((r) => r.gender === 'female'));

  const businessMale = filterAvatars(rows, 'business male');
  assert.equal(businessMale.length, 7);
  assert.ok(businessMale.every((r) => r.profession === 'Business' && r.gender === 'male'));

  // Partial words still match from the start of a word.
  const busi = filterAvatars(rows, 'busi');
  assert.equal(busi.length, 11);
  assert.ok(busi.every((r) => r.profession === 'Business'));

  const adultZero = filterAvatars(rows, 'adult 0');
  assert.equal(adultZero.length, 91);
  assert.ok(adultZero.some((r) => r.id === 'Female_Adult_01'));
  assert.ok(adultZero.some((r) => r.id === 'Male_Adult_01'));
  assert.ok(adultZero.every((r) => r.age === 'adult' && /\b0\d$/.test(r.name)));

  // Empty / whitespace queries return all rows; case and extra spaces are ignored.
  assert.equal(filterAvatars(rows, '').length, rows.length);
  assert.equal(filterAvatars(rows, '   ').length, rows.length);
  assert.deepEqual(
    filterAvatars(rows, '  MALE   Business  ').map((r) => r.id),
    businessMale.map((r) => r.id),
  );

  // Both components delegate filtering to the shared helper.
  for (const file of ['DataGridPattern.tsx', 'AvatarPalette.tsx']) {
    const source = read('react-avatar-table', 'src', file);
    assert.match(source, /\bfilterAvatars\(/, `${file} does not call filterAvatars`);
    assert.doesNotMatch(source, /\bhay\.includes\(/, `${file} still uses substring matching`);
  }
});

test('react-avatar-table: the address follows the tab and crossfade, and animTime is for the first load', () => {
  // Regression for #298: tab, fade and animTime stayed in the address, so a reload undid the choice.
  const source = read('react-avatar-table', 'src', 'App.tsx');
  const effect = source.match(/\/\/ The URL follows what is shown[\s\S]*?\}, \[([^\]]*)\]\);/);
  assert.ok(effect, 'no URL effect in App.tsx');
  assert.match(effect[0], /set\('tab', tab === 'animation' \? null : tab\)/);
  assert.match(effect[0], /set\('fade', anim\.fade === 0\.3 \? null : String\(anim\.fade\)\)/);
  assert.match(effect[0], /if \(loaded\) url\.delete\('animTime'\)/);
  for (const dep of ['tab', 'anim.fade', 'loaded']) assert.ok(effect[1].split(', ').includes(dep), `${dep} is not a dependency`);
});

test('react-avatar-table: an empty crossfade in the address keeps the default', () => {
  // Regression for #318: Number('') is 0, so ?fade= turned the crossfade off.
  const app = read('react-avatar-table', 'src', 'App.tsx');
  const declaration = app.match(/^(?:const fadeText = .*\n)?const askedFade = .*$/m);
  const choice = app.match(/^\s*fade: (FADES\..*),$/m);
  assert.ok(declaration && choice, 'the crossfade reading was not found in App.tsx');
  const fade = (search) =>
    runInNewContext(`${declaration[0]}\n${choice[1]}`, {
      params: new URLSearchParams(search),
      FADES: [{ value: 0 }, { value: 0.3 }, { value: 0.8 }],
    });
  for (const search of ['', 'fade=', 'fade=%20', 'fade=abc', 'fade=0.5']) assert.equal(fade(search), 0.3, search);
  assert.equal(fade('fade=0'), 0);
  assert.equal(fade('fade=0.3'), 0.3);
  assert.equal(fade('fade=0.8'), 0.8);
});

test('react-avatar-table: face weights in the address are clamped to 0–1', () => {
  // Regression for #296: firstWeights stored the number as it came, so
  // ?AK_25_JawOpen=5 stretched the jaw past the slider's range.
  const app = read('react-avatar-table', 'src', 'App.tsx');
  const declaration = app.match(/const firstWeights = \(\) => \{[\s\S]*?\n\};/);
  assert.ok(declaration, 'firstWeights was not found in App.tsx');
  const weights = (search) =>
    // Spread into this realm's arrays: the map is built inside the vm.
    [
      ...runInNewContext(`${declaration[0].replace('Map<string, number>', 'Map')}; firstWeights()`, {
        params: new URLSearchParams(search),
        MORPH_PARAM: /^(AK|AA_VI|AU|SR|HB)_/,
      }),
    ].map((entry) => [...entry]);
  assert.deepEqual(weights('AK_25_JawOpen=5'), [['AK_25_JawOpen', 1]]);
  assert.deepEqual(weights('AK_25_JawOpen=0.5&AA_VI_13_O=2'), [
    ['AK_25_JawOpen', 0.5],
    ['AA_VI_13_O', 1],
  ]);
  // At or below zero, and values that are not numbers, leave no weight
  // behind, so the address sync drops them instead of writing them back.
  assert.deepEqual(weights('AK_25_JawOpen=-1'), []);
  assert.deepEqual(weights('AK_25_JawOpen=abc&AU_01_X=&avatar=Business_Female_01'), []);
  assert.deepEqual(weights('AK_25_JawOpen=Infinity'), []);
});

test('vite-library: the crowd status is written only when its text changes', () => {
  const main = read('vite-library', 'main.js');
  const frame = main.match(/function frame\(time\) \{[\s\S]*?\n\}/);
  assert.ok(frame, 'frame() was not found in vite-library/main.js');
  assert.match(frame[0], /const label = `\$\{people\.length\} people:/);
  assert.match(frame[0], /if \(status\.textContent !== label\) status\.textContent = label;/);
});

test('the plain examples say so when three.js cannot be fetched', () => {
  // Regression for #284: a module script whose imports fail never runs, so its
  // catch is not reached and the page said "Loading…" for ever.
  for (const example of ['plain-html', 'face-tracking']) {
    const html = read(example, 'index.html');
    const classic = html.match(/<script>([\s\S]*?)<\/script\s*>/i);
    assert.ok(classic, `${example}: no classic script`);
    assert.ok(classic.index < html.indexOf('<script type="module"'), `${example}: it comes after the module script`);
    const status = { textContent: 'Loading…' };
    let listener;
    runInNewContext(classic[1], {
      document: { getElementById: (id) => (id === 'status' ? status : null) },
      addEventListener: (type, fn, capture) => {
        // A failed load does not bubble: only a capturing listener hears it.
        if (type === 'error' && capture === true) listener = fn;
      },
    });
    assert.ok(listener, `${example}: no capturing error listener`);
    listener({ target: { tagName: 'IMG' } });
    assert.equal(status.textContent, 'Loading…', example);
    // A classic script appended later, as MediaPipe's wasm loader is, is not
    // three.js: its failure has its own message in main.js.
    listener({ target: { tagName: 'SCRIPT', type: '' } });
    listener({ target: { tagName: 'SCRIPT', type: 'text/javascript' } });
    listener({ target: { tagName: 'LINK', type: 'module' } });
    assert.equal(status.textContent, 'Loading…', `${example}: a script that is not the module script wrote the line`);
    listener({ target: { tagName: 'SCRIPT', type: 'module' } });
    assert.match(status.textContent, /^Could not load three\.js from the CDN/, example);
  }
  // The face tracking module script is a file of the page that imports two
  // more, and a 404 on any of them fires the same event: the line owns up to it.
  assert.match(read('face-tracking', 'index.html'), /<script type="module" src="\.\/main\.js">/);
  assert.match(read('face-tracking', 'index.html'), /Could not load three\.js from the CDN \(or one of this page\\'s own scripts\)\./);
});

test('the plain examples announce their status line', () => {
  // Regression for #285: #status had no role, so a screen reader said nothing
  // when the line changed. #shapes changes every frame and must stay silent.
  for (const example of ['plain-html', 'face-tracking', 'vite-library']) {
    const tag = read(example, 'index.html').match(/<div id="status"[^>]*>/);
    assert.ok(tag, `${example}: #status was not found`);
    assert.match(tag[0], /\srole="status"/, `${example}: #status has no role="status"`);
  }
  const shapes = read('face-tracking', 'index.html').match(/<div id="shapes"[^>]*>/);
  assert.ok(shapes, '#shapes was not found');
  assert.doesNotMatch(shapes[0], /\s(role|aria-live)=/);
});

test('vite-library: disposing disables the button, removes the canvas and stops resizing', () => {
  const main = read('vite-library', 'main.js');
  const unmount = main.match(/function unmount\(\) \{[\s\S]*?\n\}/);
  assert.ok(unmount, 'unmount() was not found in vite-library/main.js');
  assert.match(unmount[0], /if \(disposed\) return;/);
  assert.match(unmount[0], /removeEventListener\('resize', resize\);/);
  assert.match(unmount[0], /renderer\.domElement\.remove\(\);/);
  assert.match(unmount[0], /unmountButton\.disabled = true;/);
  assert.match(main, /if \(disposed\) \{\n\s+mid\.dispose\(\);\n\s+low\.dispose\(\);\n\s+return;\n\s+\}/);
});

test('react-three-fiber: the panel shows a status line while the avatars load, hidden by a failure', () => {
  const app = read('react-three-fiber', 'src', 'App.jsx');
  // One status element for the whole life of the panel: only its text
  // changes, which is what a screen reader announces. It sits where the
  // failure line goes, after the controls, so they stay put when it empties.
  assert.equal(app.match(/role="status"/g)?.length, 1);
  const status = app.match(/\n *<p className="status" role="status">\n\s*\{loadingAvatars && !failureLine \? 'Loading the avatars…' : ''\}\n\s*<\/p>/);
  assert.ok(status, 'the status element is not always rendered with only its text depending on loading');
  assert.ok(status.index > app.indexOf('id="shown"'), 'the status line comes before the controls');
  assert.ok(status.index < app.indexOf('{failureLine && ('), 'the status line comes after the failure line');
  assert.match(read('react-three-fiber', 'index.html'), /\.panel \.status:empty \{ margin: 0; \}/);
  assert.match(app, /const loading = !\(female && male\) && !femaleFailedUrl && !maleFailedUrl;/);
  assert.match(app, /onLoadingChange\(loading\)/);
  assert.match(app, /onLoadingChange\(false\)/);
});

test('face-tracking: the fake input button toggles the fake source off', () => {
  const main = read('face-tracking', 'main.js');
  assert.match(main, /fakeButton\.textContent = 'Stop fake input';/);
  assert.match(main, /fakeButton\.textContent = 'Try without a camera';/);
  assert.match(main, /if \(fakeRunning\) stopSource\(\);/);
  assert.match(main, /else startFake\(\);/);
});

test('fetch-avatars: each example lists the files its code names, and its README and error line point to it', async () => {
  const { EXAMPLES, filesFor } = await import('./fetch-avatars.mjs');
  const index = {
    avatars: [
      {
        id: 'Female_Adult_01',
        levels: { mid: { file: 'Female_Adult_01.mid.glb', sha256: 'a'.repeat(64) } },
        thumbnail: { file: 'thumbs/Female_Adult_01.webp', sha256: 'b'.repeat(64) },
      },
      {
        id: 'Male_Adult_01',
        levels: {
          mid: { file: 'Male_Adult_01.mid.glb', sha256: 'c'.repeat(64) },
          low: { file: 'Male_Adult_01.low.glb', sha256: 'd'.repeat(64) },
        },
        thumbnail: { file: 'thumbs/Male_Adult_01.webp', sha256: 'e'.repeat(64) },
      },
    ],
    animations: {
      files: [
        { file: 'rocketbox-anims-male.glb', sha256: 'f'.repeat(64) },
        { file: 'rocketbox-anims-female.glb', sha256: '0'.repeat(64) },
      ],
    },
  };
  const names = (example) => filesFor(example, index).map((file) => file.file);
  assert.deepEqual(names('plain-html'), ['Female_Adult_01.mid.glb']);
  assert.deepEqual(names('face-tracking'), ['Male_Adult_01.mid.glb']);
  assert.deepEqual(names('vite-library'), ['Male_Adult_01.mid.glb', 'Male_Adult_01.low.glb', 'animations/rocketbox-anims-male.glb']);
  assert.deepEqual(names('react-three-fiber'), ['Female_Adult_01.mid.glb', 'Male_Adult_01.mid.glb']);
  for (const example of Object.keys(EXAMPLES)) {
    assert.match(read(example, 'README.md'), new RegExp(`node \\.\\./fetch-avatars\\.mjs ${example}`), `${example}: README does not start with the fetch command`);
    assert.match(read(example, 'README.md'), /\?base=https:\/\/ch-bas\.github\.io\/rocketbox-threejs\//, `${example}: README does not show the ?base= shortcut`);
    assert.doesNotMatch(read(example, 'README.md'), /cp \.\.\/\.\.\/out\//, `${example}: README still tells newcomers to copy from out/`);
  }
  assert.match(read('README.md'), /node examples\/fetch-avatars\.mjs/);
  for (const file of ['plain-html/index.html', 'face-tracking/main.js', 'vite-library/main.js']) {
    assert.match(read(...file.split('/')), /Could not load[^\n]*\?base=https:\/\/ch-bas\.github\.io\/rocketbox-threejs\//, `${file}: the error line does not name ?base=`);
  }
});

test('fetch-avatars: the avatar table gets the manifest, mid files, thumbnails and clip sets', async () => {
  const { filesFor } = await import('./fetch-avatars.mjs');
  const index = {
    avatars: [
      {
        id: 'Female_Adult_01',
        levels: {
          high: { file: 'Female_Adult_01.high.glb', sha256: 'a'.repeat(64) },
          mid: { file: 'Female_Adult_01.mid.glb', sha256: 'b'.repeat(64) },
        },
        thumbnail: { file: 'thumbs/Female_Adult_01.webp', sha256: 'c'.repeat(64) },
      },
    ],
    animations: {
      files: [
        { file: 'rocketbox-anims-female.glb', sha256: 'd'.repeat(64) },
        { file: 'index.json', sha256: 'e'.repeat(64) },
      ],
    },
  };
  assert.deepEqual(filesFor('react-avatar-table', index), [
    { file: 'index.json', sha256: null },
    { file: 'Female_Adult_01.mid.glb', sha256: 'b'.repeat(64) },
    { file: 'thumbs/Female_Adult_01.webp', sha256: 'c'.repeat(64) },
    { file: 'animations/rocketbox-anims-female.glb', sha256: 'd'.repeat(64) },
  ]);
});

test('fetch-avatars: downloads an example\'s files and stops on a wrong sha256', async () => {
  const { fetchExample } = await import('./fetch-avatars.mjs');
  const body = Buffer.from('not really a glb');
  const good = createHash('sha256').update(body).digest('hex');
  const index = {
    avatars: [
      {
        id: 'Female_Adult_01',
        levels: {
          high: { file: 'Female_Adult_01.high.glb', sha256: good },
          mid: { file: 'Female_Adult_01.mid.glb', sha256: good },
        },
        thumbnail: { file: 'thumbs/Female_Adult_01.webp', sha256: good },
      },
    ],
    animations: { files: [{ file: 'rocketbox-anims-female.glb', sha256: good }] },
  };
  let servedIndex = index;
  const server = createServer((request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    if (path === '/index.json') return response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(servedIndex));
    if (path === '/Female_Adult_01.mid.glb' || path === '/thumbs/Female_Adult_01.webp' || path === '/animations/rocketbox-anims-female.glb') {
      return response.writeHead(200).end(body);
    }
    response.writeHead(404).end();
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}/`;
  const root = mkdtempSync(join(tmpdir(), 'rocketbox-fetch-'));
  try {
    const logs = [];
    const result = await fetchExample('plain-html', { base, root, log: (line) => logs.push(line) });
    assert.equal(result.dir, join(root, 'examples', 'plain-html', 'avatars'));
    assert.deepEqual(readFileSync(join(result.dir, 'Female_Adult_01.mid.glb')), body);

    // A second run keeps the verified file without downloading it again.
    logs.length = 0;
    await fetchExample('plain-html', { base, root, log: (line) => logs.push(line) });
    assert.match(logs.join('\n'), /already there/);

    // The avatar table gets the mid level, its thumbnail, the clip set and
    // index.json as it was served: the dev server hides the levels that are
    // not on disk, so nothing is trimmed here.
    const tableRoot = mkdtempSync(join(tmpdir(), 'rocketbox-fetch-table-'));
    try {
      await fetchExample('react-avatar-table', { base, root: tableRoot, log: () => {} });
      assert.equal(readFileSync(join(tableRoot, 'out', 'index.json'), 'utf8'), JSON.stringify(index));
      for (const file of ['Female_Adult_01.mid.glb', 'thumbs/Female_Adult_01.webp', 'animations/rocketbox-anims-female.glb']) {
        assert.deepEqual(readFileSync(join(tableRoot, 'out', ...file.split('/'))), body, file);
      }
      // A run that was cut short picks up where it stopped.
      rmSync(join(tableRoot, 'out', 'thumbs'), { recursive: true });
      const again = [];
      await fetchExample('react-avatar-table', { base, root: tableRoot, log: (line) => again.push(line) });
      assert.match(again.join('\n'), /index\.json \(already there\)/);
      assert.deepEqual(readFileSync(join(tableRoot, 'out', 'thumbs', 'Female_Adult_01.webp')), body);
    } finally {
      rmSync(tableRoot, { recursive: true, force: true });
    }

    // A wrong checksum stops the run and leaves no file behind.
    servedIndex = {
      ...index,
      avatars: [{ ...index.avatars[0], levels: { mid: { file: 'Female_Adult_01.mid.glb', sha256: '0'.repeat(64) } } }],
    };
    const badRoot = mkdtempSync(join(tmpdir(), 'rocketbox-fetch-bad-'));
    try {
      await assert.rejects(
        fetchExample('plain-html', { base, root: badRoot, log: () => {} }),
        /sha256 .* does not match index\.json/,
      );
      assert.equal(existsSync(join(badRoot, 'examples', 'plain-html', 'avatars', 'Female_Adult_01.mid.glb')), false);
    } finally {
      rmSync(badRoot, { recursive: true, force: true });
    }
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

/** A local server for the fetch-avatars tests: `routes` maps a path to a body, and `seen` lists every path asked for. */
async function serveFiles(routes) {
  const seen = [];
  const server = createServer((request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    seen.push(path);
    const body = typeof routes[path] === 'function' ? routes[path]() : routes[path];
    if (body === undefined) return response.writeHead(404).end();
    response.writeHead(200).end(body);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { server, seen, base: `http://127.0.0.1:${server.address().port}/` };
}

test('fetch-avatars: a file name in index.json that leaves the folder or the base is refused', async () => {
  const { fetchExample } = await import('./fetch-avatars.mjs');
  const body = Buffer.from('not really a glb');
  const sha256 = createHash('sha256').update(body).digest('hex');
  let name = '';
  const { server, seen, base } = await serveFiles({
    '/site/index.json': () => JSON.stringify({ avatars: [{ id: 'A', levels: { mid: { file: name, sha256 } } }] }),
    '/site/A.mid.glb': body,
    '/escaped.glb': body,
    '/elsewhere.glb': body,
  });
  // The repository root sits two folders down, so a name that climbs out of
  // out/ would still land inside the temporary folder.
  const top = mkdtempSync(join(tmpdir(), 'rocketbox-fetch-hostile-'));
  const root = join(top, 'a', 'b');
  const written = () => readdirSync(top, { recursive: true }).filter((entry) => statSync(join(top, entry)).isFile());
  try {
    const hostile = [
      '../../escaped.glb',
      '../escaped.glb',
      'thumbs/../../escaped.glb',
      '%2e%2e/%2e%2e/escaped.glb',
      '..\\..\\escaped.glb',
      '/escaped.glb',
      '//127.0.0.1/escaped.glb',
      `${base}elsewhere.glb`,
      'file:///etc/hosts',
    ];
    for (name of hostile) {
      seen.length = 0;
      await assert.rejects(fetchExample('react-avatar-table', { base: `${base}site/`, root, log: () => {} }), /outside the download folder/, name);
      assert.deepEqual(seen, ['/site/index.json'], `${name}: something was fetched`);
      assert.deepEqual(written(), [], `${name}: something was written`);
    }
    name = 'A.mid.glb';
    await fetchExample('react-avatar-table', { base: `${base}site/`, root, log: () => {} });
    assert.deepEqual(written().sort(), [join('a', 'b', 'out', 'A.mid.glb'), join('a', 'b', 'out', 'index.json')]);
  } finally {
    server.close();
    rmSync(top, { recursive: true, force: true });
  }
});

test('fetch-avatars: the avatar table leaves an out/ that holds a build as it is', async () => {
  const { fetchExample } = await import('./fetch-avatars.mjs');
  const body = Buffer.from('the site copy');
  const sha256 = createHash('sha256').update(body).digest('hex');
  const index = {
    avatars: [
      {
        id: 'A',
        levels: { high: { file: 'A.high.glb', sha256 }, mid: { file: 'A.mid.glb', sha256 } },
        thumbnail: { file: 'thumbs/A.webp', sha256 },
      },
    ],
  };
  const { server, seen, base } = await serveFiles({ '/index.json': JSON.stringify(index), '/A.mid.glb': body, '/thumbs/A.webp': body });
  const snapshot = (dir) =>
    Object.fromEntries(
      readdirSync(dir, { recursive: true })
        .filter((entry) => statSync(join(dir, entry)).isFile())
        .sort()
        .map((entry) => [entry, readFileSync(join(dir, entry), 'utf8')]),
    );
  // Each case is an out/ as someone's own work left it; the run must refuse
  // and leave every byte, and add nothing.
  const cases = {
    'a local index.json with more levels': { 'index.json': '{"avatars":[],"mine":true}', 'A.mid.glb': 'the site copy' },
    'a pipeline build': { 'report.json': '{"avatars":[]}' },
    'a packaged release': { 'release/index.json': '{"avatars":[]}' },
    'a mid file built here': { 'A.mid.glb': 'a local build' },
    "the site's index.json beside a file built here": { 'index.json': JSON.stringify(index), 'A.mid.glb': 'a local build' },
  };
  try {
    for (const [what, filesThere] of Object.entries(cases)) {
      const root = mkdtempSync(join(tmpdir(), 'rocketbox-fetch-build-'));
      try {
        for (const [file, text] of Object.entries(filesThere)) {
          mkdirSync(join(root, 'out', ...file.split('/').slice(0, -1)), { recursive: true });
          writeFileSync(join(root, 'out', ...file.split('/')), text);
        }
        const before = snapshot(root);
        seen.length = 0;
        await assert.rejects(fetchExample('react-avatar-table', { base, root, log: () => {} }), /nothing was changed.*\?base=/, what);
        assert.deepEqual(snapshot(root), before, what);
        assert.deepEqual(seen, ['/index.json'], `${what}: a file was downloaded`);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  } finally {
    server.close();
  }
});

test('fetch-avatars: the failure lines say what went wrong', async () => {
  const { fetchExample, filesFor } = await import('./fetch-avatars.mjs');
  const root = mkdtempSync(join(tmpdir(), 'rocketbox-fetch-errors-'));
  const quiet = { root, log: () => {} };
  let hang;
  const server = createServer((request, response) => {
    if (request.url === '/html/index.json') return response.writeHead(200).end('<!doctype html>');
    if (request.url === '/slow/index.json') return void (hang = response); // never answered
    response.writeHead(404).end();
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}/`;
  try {
    // "constructor" is on every object's prototype; it is not an example.
    for (const name of ['constructor', 'toString', '__proto__']) {
      assert.throws(() => filesFor(name, {}), /unknown example/);
      await assert.rejects(fetchExample(name, { ...quiet, base }), /unknown example/);
    }
    // An index that lists the file without a checksum is not "not in index.json".
    const bare = { avatars: [{ id: 'Female_Adult_01', levels: { mid: { file: 'Female_Adult_01.mid.glb' } } }] };
    assert.throws(() => filesFor('plain-html', bare), /lists Female_Adult_01\.mid\.glb without a sha256/);
    assert.throws(() => filesFor('face-tracking', bare), /Male_Adult_01\.mid\.glb is not in index\.json/);
    // Nothing listens on the port of a server that has just closed.
    const closed = createServer();
    await new Promise((done) => closed.listen(0, '127.0.0.1', done));
    const dead = `http://127.0.0.1:${closed.address().port}/`;
    await new Promise((done) => closed.close(done));
    await assert.rejects(fetchExample('plain-html', { ...quiet, base: dead }), (error) => {
      assert.ok(error.message.includes(`could not fetch ${dead}index.json`), error.message);
      assert.match(error.message, /needs the network/);
      assert.match(error.message, /\?base=https:\/\/ch-bas\.github\.io\/rocketbox-threejs\//);
      return true;
    });
    await assert.rejects(fetchExample('plain-html', { ...quiet, base: `${base}html/` }), (error) => {
      assert.ok(error.message.includes(`${base}html/index.json is not JSON`), error.message);
      return true;
    });
    await assert.rejects(fetchExample('plain-html', { ...quiet, base: `${base}slow/`, timeout: 200 }), /could not fetch .*slow\/index\.json: no answer within 0\.2 s/);
    assert.deepEqual(readdirSync(root), []);
  } finally {
    hang?.destroy();
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

