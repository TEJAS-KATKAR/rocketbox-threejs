// Downloads the avatar files an example needs from the project site into the
// folder the example serves them from, checking each file's sha256 against
// index.json.
//
//   node examples/fetch-avatars.mjs plain-html
//   node examples/fetch-avatars.mjs face-tracking
//   node examples/fetch-avatars.mjs vite-library
//   node examples/fetch-avatars.mjs react-three-fiber
//   node examples/fetch-avatars.mjs react-avatar-table
//
// Options:
//   --base <url>   where index.json and the files are served (default: the project site)
//   --help, -h     show this message without reading or writing

import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from '../pipeline/paths.mjs';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const DEFAULT_BASE = 'https://ch-bas.github.io/rocketbox-threejs/';

const USAGE = `Fetch the avatar files an example needs from the project site.

Usage: node examples/fetch-avatars.mjs <example> [--base <url>]

Examples:
  plain-html           Female_Adult_01.mid.glb into examples/plain-html/avatars/
  face-tracking        Male_Adult_01.mid.glb into examples/face-tracking/avatars/
  vite-library         Male_Adult_01 mid and low, and the male clip set, into examples/vite-library/public/avatars/
  react-three-fiber    Female_Adult_01 and Male_Adult_01 mid into examples/react-three-fiber/public/avatars/
  react-avatar-table   index.json, every mid file, its thumbnail and the clip sets into out/

Options:
  --base <url>   where index.json and the files are served (default: ${DEFAULT_BASE})
  --help, -h     show this message without reading or writing`;

// Files each example names, relative to the release root, and the folder they
// go in, relative to the repository root.
export const EXAMPLES = {
  'plain-html': { dir: 'examples/plain-html/avatars', files: ['Female_Adult_01.mid.glb'] },
  'face-tracking': { dir: 'examples/face-tracking/avatars', files: ['Male_Adult_01.mid.glb'] },
  'vite-library': {
    dir: 'examples/vite-library/public/avatars',
    files: ['Male_Adult_01.mid.glb', 'Male_Adult_01.low.glb', 'animations/rocketbox-anims-male.glb'],
  },
  'react-three-fiber': {
    dir: 'examples/react-three-fiber/public/avatars',
    files: ['Female_Adult_01.mid.glb', 'Male_Adult_01.mid.glb'],
  },
  'react-avatar-table': { dir: 'out', fromIndex: true },
};

/** The files an example needs, as `{ file, sha256 }` from the release's index.json. */
export function filesFor(example, index) {
  const spec = EXAMPLES[example];
  if (!spec) throw new Error(`unknown example "${example}"; expected one of ${Object.keys(EXAMPLES).join(', ')}`);
  const checksums = new Map();
  for (const avatar of index.avatars ?? []) {
    for (const level of Object.values(avatar.levels ?? {})) {
      if (level?.file && level.sha256) checksums.set(level.file, level.sha256);
    }
    if (avatar.thumbnail?.file && avatar.thumbnail.sha256) checksums.set(avatar.thumbnail.file, avatar.thumbnail.sha256);
  }
  for (const file of index.animations?.files ?? []) {
    if (file?.file && file.sha256) checksums.set(`animations/${file.file}`, file.sha256);
  }
  const entry = (file) => {
    const sha256 = checksums.get(file);
    if (!sha256) throw new Error(`${file} is not in index.json`);
    return { file, sha256 };
  };
  if (!spec.fromIndex) return spec.files.map(entry);
  const files = [{ file: 'index.json', sha256: null }];
  for (const avatar of index.avatars ?? []) {
    const mid = avatar.levels?.mid?.file;
    if (mid) files.push(entry(mid));
    if (avatar.thumbnail?.file) files.push(entry(avatar.thumbnail.file));
  }
  for (const file of index.animations?.files ?? []) {
    if (file?.file?.endsWith('.glb')) files.push(entry(`animations/${file.file}`));
  }
  return files;
}

/** The manifest with only the levels whose files are in `files`. */
function manifestFor(files, index) {
  const have = new Set(files.map((file) => file.file));
  return {
    ...index,
    avatars: (index.avatars ?? []).map((avatar) => ({
      ...avatar,
      levels: Object.fromEntries(Object.entries(avatar.levels ?? {}).filter(([, level]) => have.has(level?.file))),
    })),
  };
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function download(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

/**
 * Downloads the files for `example` into `root` (the repository root) from
 * `base`, checking each file's sha256 against index.json.
 */
export async function fetchExample(example, { base = DEFAULT_BASE, root = ROOT, log = console.log } = {}) {
  const spec = EXAMPLES[example];
  if (!spec) throw new Error(`unknown example "${example}"; expected one of ${Object.keys(EXAMPLES).join(', ')}`);
  const baseUrl = base.endsWith('/') ? base : `${base}/`;
  const index = JSON.parse((await download(new URL('index.json', baseUrl))).toString('utf8'));
  const files = filesFor(example, index);
  const dir = join(root, spec.dir);
  for (const { file, sha256: expected } of files) {
    const dest = join(dir, file);
    if (file === 'index.json') {
      await mkdir(dir, { recursive: true });
      await writeFile(dest, `${JSON.stringify(manifestFor(files, index), null, 2)}\n`);
      log(`${example}: ${file}`);
      continue;
    }
    if (expected) {
      try {
        if (sha256(await readFile(dest)) === expected) {
          log(`${example}: ${file} (already there)`);
          continue;
        }
      } catch {
        // Not there yet.
      }
    }
    const bytes = await download(new URL(file, baseUrl));
    const actual = sha256(bytes);
    if (expected && actual !== expected) {
      throw new Error(`${file}: sha256 ${actual} does not match index.json (${expected})`);
    }
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, bytes);
    log(`${example}: ${file}`);
  }
  return { dir, files: files.length };
}

function parseArgs(argv) {
  const args = { example: null, base: DEFAULT_BASE, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') args.help = true;
    else if (arg === '--base') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error('--base needs a URL');
      args.base = value;
    } else if (arg.startsWith('--base=')) {
      args.base = arg.slice('--base='.length);
      if (!args.base) throw new Error('--base needs a URL');
    } else if (arg.startsWith('-')) throw new Error(`unknown option ${arg}`);
    else if (args.example === null) args.example = arg;
    else throw new Error(`unexpected argument ${arg}`);
  }
  return args;
}

if (isMain(import.meta.url)) {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  if (args.help) {
    console.log(USAGE);
  } else if (!args.example) {
    console.error(USAGE);
    process.exit(1);
  } else {
    try {
      const { dir, files } = await fetchExample(args.example, { base: args.base });
      console.log(`${args.example}: ${files} file${files === 1 ? '' : 's'} in ${dir}`);
    } catch (error) {
      console.error(error.message);
      process.exit(1);
    }
  }
}
