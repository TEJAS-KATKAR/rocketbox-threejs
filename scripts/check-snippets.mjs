#!/usr/bin/env node
// Type-checks the TypeScript in the documentation against src/lib/.
//
//   node scripts/check-snippets.mjs      needs the root install (npm install)
//
// It takes each `ts` (or `typescript`) block, and each `js` (or `javascript`)
// block that imports from rocketbox-threejs, of README.md, src/README.md,
// docs/api.md and docs/wiki/*.md, and checks them all in one run of the compiler:
//   - an example is a module of its own. Every export of the library, and the
//     names in GLOBALS below, are there without an import, because the text
//     around an example often says where they come from. What an example
//     declares or imports itself comes first;
//   - a signature (`function loadAvatar(…): …;`, `getBone(…): …;`) is a
//     declaration, so the types it names must exist.
//
// To leave a block out, put this on the line above it:
//   <!-- snippet: skip: why it is not meant to compile -->
//
// Each error is printed as "file:line: what is wrong". Exit code 1 when there
// is one.

import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { isMain } from '../pipeline/paths.mjs';
import { parseMarkdown } from './check-docs.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIBRARY = path.join(ROOT, 'src/lib/index.ts');
// The blocks are files in memory, in a folder where three and its types resolve.
const SNIPPETS = path.join(ROOT, 'src/snippets');

/** The names the examples use without declaring them, besides the library's exports. */
const GLOBALS = `
import type * as three from 'three';
import type { GLTF as Gltf, GLTFLoader as Loader } from 'three/addons/loaders/GLTFLoader.js';
import type { AvatarAnimator, ClipSet, FaceExpression, Avatar } from 'rocketbox-threejs';
declare global {
  // your scene and render loop
  const THREE: typeof three;
  const Timer: typeof three.Timer;
  const scene: three.Scene;
  const camera: three.PerspectiveCamera;
  const renderer: three.WebGLRenderer;
  const timer: three.Timer;
  const delta: number;
  const manager: three.LoadingManager;
  const gltf: Gltf;
  const material: three.MeshStandardMaterial;
  const direction: three.Vector3;
  const chair: three.Object3D;
  const phone: three.Object3D;
  // from the steps before
  const avatar: Avatar;
  const template: Avatar;
  const animator: AvatarAnimator;
  const face: FaceExpression;
  const clips: ClipSet;
  const clip: three.AnimationClip;
  const walkClip: three.AnimationClip;
  const dance: three.AnimationClip;
  const record: { id: string; gender: 'male' | 'female' };
  const isMale: boolean;
  const speed: number;
  // types in the signatures
  type AnimationAction = three.AnimationAction;
  type AnimationClip = three.AnimationClip;
  type Bone = three.Bone;
  type Camera = three.Camera;
  type GLTF = Gltf;
  type GLTFLoader = Loader;
  type Mesh = three.Mesh;
  type Object3D = three.Object3D;
  type Vector3 = three.Vector3;
}
`;

const OPTIONS = {
  target: ts.ScriptTarget.ES2022,
  lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  paths: { 'rocketbox-threejs': [LIBRARY] },
  strict: true,
  skipLibCheck: true,
  noEmit: true,
  types: [],
};

/** The tags of the blocks to check; a JavaScript one only when it imports the library. */
const TS = new Set(['ts', 'typescript']);
const JS = new Set(['js', 'javascript']);

const parse = (code) => ts.createSourceFile('block.ts', code, ts.ScriptTarget.ES2022);

/** Whether every statement only declares something, with no value or body. */
const isSignature = (code) =>
  parse(code).statements.every(
    (s) =>
      ts.isInterfaceDeclaration(s) ||
      ts.isTypeAliasDeclaration(s) ||
      (ts.isFunctionDeclaration(s) && !s.body) ||
      (ts.isClassDeclaration(s) && s.members.every((m) => !m.body && !m.initializer)) ||
      (ts.isVariableStatement(s) && s.declarationList.declarations.every((d) => !d.initializer && s.declarationList.flags & ts.NodeFlags.Const)),
  );

/** The module to compile for a block. It keeps the block's line numbers. */
function moduleFor(code) {
  if (isSignature(code)) return `declare namespace Snippet { ${code}\n}\nexport {};`;
  // a member of a class: `getBone(name: string): Bone | undefined;` or `new ClipSet(clips: …);`
  const member = `interface Snippet { ${code.replace(/^new (\w+)([^]*);/, 'new $2: $1;')}\n}\nexport {};`;
  if (parse(code).parseDiagnostics.length > 0 && parse(member).parseDiagnostics.length === 0) return member;
  return `${code}\nexport {};`;
}

/** Every export of the library as a global, the value and the type. */
function libraryGlobals(program) {
  const checker = program.getTypeChecker();
  const lines = checker.getExportsOfModule(checker.getSymbolAtLocation(program.getSourceFile(LIBRARY))).flatMap((symbol) => {
    const { flags } = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    const from = `import('rocketbox-threejs').${symbol.name}`;
    return [
      ...(flags & ts.SymbolFlags.Value ? [`const ${symbol.name}: typeof ${from};`] : []),
      ...(flags & ts.SymbolFlags.Type ? [`type ${symbol.name} = ${from};`] : []),
    ];
  });
  return `declare global { ${lines.join('\n')} }\nexport {};`;
}

/**
 * Checks the blocks of the given Markdown files ({ 'docs/a.md': 'text' }).
 * Returns the findings, the skipped blocks, and how many blocks were checked.
 */
export function checkSnippets(docs) {
  const findings = [];
  const skipped = [];
  const sources = new Map(); // path of the file in memory -> { code, file, line }
  for (const [file, text] of Object.entries(docs)) {
    const lines = text.split(/\r?\n/);
    for (const { lang, text: code, line } of parseMarkdown(text).codeBlocks) {
      if (!TS.has(lang) && !(JS.has(lang) && /from ['"]rocketbox-threejs['"]/.test(code))) continue;
      const marker = /^\s*<!--\s*snippet:\s*skip\b:?(.*)-->\s*$/.exec(lines[line - 2] ?? '');
      if (!marker) sources.set(path.join(SNIPPETS, `${sources.size}.ts`), { code: moduleFor(code), file, line });
      else if (marker[1].trim() === '') findings.push({ file, line: line - 1, message: 'say why the block is skipped: <!-- snippet: skip: the reason -->' });
      else skipped.push({ file, line, reason: marker[1].trim() });
    }
  }

  const host = ts.createCompilerHost(OPTIONS);
  const { getSourceFile, fileExists } = host;
  host.fileExists = (name) => sources.has(path.normalize(name)) || fileExists(name);
  host.getSourceFile = (name, ...rest) => {
    const source = sources.get(path.normalize(name));
    return source ? ts.createSourceFile(name, source.code, ts.ScriptTarget.ES2022, true) : getSourceFile(name, ...rest);
  };
  const library = ts.createProgram([LIBRARY], OPTIONS, host);
  const checked = sources.size;
  sources.set(path.join(SNIPPETS, 'globals.d.ts'), { code: GLOBALS });
  sources.set(path.join(SNIPPETS, 'library.d.ts'), { code: libraryGlobals(library) });
  const program = ts.createProgram([...sources.keys()], OPTIONS, host, library);

  for (const diagnostic of ts.getPreEmitDiagnostics(program)) {
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n  ');
    const source = diagnostic.file && sources.get(path.normalize(diagnostic.file.fileName));
    // skipLibCheck leaves the .d.ts files out, so this is the library or the setup
    if (!source?.file) throw new Error(`${diagnostic.file?.fileName ?? 'TypeScript'}: ${message}`);
    const { line } = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
    findings.push({ file: source.file, line: source.line + 1 + line, message });
  }
  return { findings, skipped, checked };
}

if (isMain(import.meta.url)) {
  const wiki = readdirSync(path.join(ROOT, 'docs/wiki')).filter((f) => f.endsWith('.md'));
  const files = ['README.md', 'src/README.md', 'docs/api.md', ...wiki.map((f) => `docs/wiki/${f}`)];
  const { findings, skipped, checked } = checkSnippets(Object.fromEntries(files.map((f) => [f, readFileSync(path.join(ROOT, f), 'utf8')])));
  for (const { file, line, reason } of skipped) console.log(`${file}:${line}: skipped: ${reason}`);
  for (const { file, line, message } of findings) console.error(`${file}:${line}: ${message}`);
  console.log(`${checked} code blocks checked, ${skipped.length} skipped, ${findings.length} error(s)`);
  process.exitCode = findings.length > 0 ? 1 : 0;
}
