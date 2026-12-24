// Downloads the avatar files an example needs from the project site into the
// folder the example serves them from, checking each file's sha256 against
// index.json. For react-avatar-table the folder is the repository's out/: an
// out/ that already holds a build, another release or a file that differs from
// the site's is left as it is, and the command says so.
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
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inside, isMain } from '../pipeline/paths.mjs';
import { MANIFEST_PLACES } from './react-avatar-table/avatar-manifest.js';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const DEFAULT_BASE = 'https://ch-bas.github.io/rocketbox-threejs/';
const TIMEOUT_MS = 60_000;

const USAGE = `Fetch the avatar files an example needs from the project site.

Usage: node examples/fetch-avatars.mjs <example> [--base <url>]

Examples:
  plain-html           Female_Adult_01.mid.glb into examples/plain-html/avatars/
  face-tracking        Male_Adult_01.mid.glb into examples/face-tracking/avatars/
  vite-library         Male_Adult_01 mid and low, and the male clip set, into examples/vite-library/public/avatars/
  react-three-fiber    Female_Adult_01 and Male_Adult_01 mid into examples/react-three-fiber/public/avatars/
  react-avatar-table   index.json, every mid file, its thumbnail and the clip sets into out/
                       (233 files, about 136 MB; an out/ that holds a build is left as it is)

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

/** The entry of EXAMPLES for `example`. An own-property lookup: "constructor" is not an example. */
function specFor(example) {
  if (!Object.hasOwn(EXAMPLES, example)) {
    throw new Error(`unknown example "${example}"; expected one of ${Object.keys(EXAMPLES).join(', ')}`);
  }
  return EXAMPLES[example];
}

/** The files an example needs, as `{ file, sha256 }` from the release's index.json. */
export function filesFor(example, index) {
  const spec = specFor(example);
  // Every file the index lists, with its sha256 (undefined when the index has none).
  const checksums = new Map();
  for (const avatar of index.avatars ?? []) {
    for (const level of Object.values(avatar.levels ?? {})) {
      if (level?.file) checksums.set(level.file, level.sha256);
    }
    if (avatar.thumbnail?.file) checksums.set(avatar.thumbnail.file, avatar.thumbnail.sha256);
  }
  for (const file of index.animations?.files ?? []) {
    if (file?.file) checksums.set(`animations/${file.file}`, file.sha256);
  }
  const entry = (file) => {
    if (!checksums.has(file)) throw new Error(`${file} is not in index.json`);
    const sha256 = checksums.get(file);
    if (!sha256) {
      throw new Error(`index.json lists ${file} without a sha256, so the download cannot be checked; a release's index.json has one for every file`);
    }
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

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * Where `file`, a name from index.json, is written under `dir` and fetched
 * from under `baseUrl`. The names come from a downloaded document, so one that
 * would leave the folder or the base (`..`, an absolute path, a backslash, a
 * full URL, `%2e%2e`) is refused before anything is fetched or written.
 */
function placeFor(file, dir, baseUrl) {
  const refuse = () => new Error(`index.json names a file outside the download folder: ${JSON.stringify(file)}; nothing was written for it`);
  if (typeof file !== 'string' || file.includes('\\') || file.startsWith('/') || /^[a-z][a-z\d+.-]*:/i.test(file)) throw refuse();
  if (file.split('/').some((part) => part === '' || part === '.' || part === '..')) throw refuse();
  const url = new URL(file, baseUrl);
  if (!url.href.startsWith(baseUrl.href)) throw refuse();
  try {
    return { dest: inside(dir, file), url };
  } catch {
    throw refuse();
  }
}

async function download(url, timeout) {
  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(timeout) });
    if (response.ok) return Buffer.from(await response.arrayBuffer());
  } catch (error) {
    const why = error?.name === 'TimeoutError' ? `no answer within ${timeout / 1000} s` : (error?.cause?.message ?? error?.message ?? error);
    throw new Error(
      `could not fetch ${url}: ${why}. The download needs the network: check the connection (and --base), or skip the download and add ?base=${DEFAULT_BASE} to the page URL`,
    );
  }
  throw new Error(`${url} answered HTTP ${response.status}`);
}

/** Written under a temporary name first, so a run that is cut short leaves no half file under the real one. */
async function writeWhole(dest, bytes) {
  await mkdir(dirname(dest), { recursive: true });
  await writeFile(`${dest}.part`, bytes);
  await rename(`${dest}.part`, dest);
}

/**
 * Downloads the files for `example` into `root` (the repository root) from
 * `base`, checking each file's sha256 against index.json.
 *
 * react-avatar-table writes into out/, which may hold a build. It adds what
 * is missing and nothing else: with a pipeline or packager manifest there, an
 * index.json that is not the site's, or a file whose bytes differ from the
 * site's, it stops before writing anything.
 */
export async function fetchExample(example, { base = DEFAULT_BASE, root = ROOT, log = console.log, timeout = TIMEOUT_MS } = {}) {
  const spec = specFor(example);
  const baseUrl = new URL(base.endsWith('/') ? base : `${base}/`);
  const indexUrl = new URL('index.json', baseUrl);
  const indexBytes = await download(indexUrl, timeout);
  let index;
  try {
    index = JSON.parse(indexBytes.toString('utf8'));
  } catch {
    throw new Error(`${indexUrl} is not JSON; is --base the folder that holds index.json?`);
  }
  const dir = join(root, spec.dir);
  const files = filesFor(example, index).map((entry) => ({ ...entry, ...placeFor(entry.file, dir, baseUrl) }));
  const leftAlone = `nothing was changed. To keep it, skip the download and add ?base=${DEFAULT_BASE} to the page URL`;
  if (spec.fromIndex) {
    const build = MANIFEST_PLACES.find((place) => place !== 'index.json' && existsSync(join(dir, place)));
    if (build) throw new Error(`${join(spec.dir, build)} is there, so ${spec.dir}/ holds a local build: ${leftAlone}`);
  }
  // What is on disk already, read before the first write.
  const have = new Set();
  for (const { file, dest, sha256: expected } of files) {
    let bytes;
    try {
      bytes = await readFile(dest);
    } catch {
      continue; // Not there yet.
    }
    if (expected ? sha256(bytes) === expected : bytes.equals(indexBytes)) have.add(file);
    else if (spec.fromIndex) throw new Error(`${join(spec.dir, file)} is there and is not the site's copy: ${leftAlone}`);
  }
  for (const { file, dest, url, sha256: expected } of files) {
    if (have.has(file)) {
      log(`${example}: ${file} (already there)`);
      continue;
    }
    // index.json is written as it was served, every level listed: the dev
    // server offers only the levels whose files are on disk.
    const bytes = file === 'index.json' ? indexBytes : await download(url, timeout);
    const actual = sha256(bytes);
    if (expected && actual !== expected) {
      throw new Error(`${file}: sha256 ${actual} does not match index.json (${expected})`);
    }
    await writeWhole(dest, bytes);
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
