// Tests of scripts/check-snippets.mjs: node --test 'scripts/*.test.mjs'

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkSnippets } from './check-snippets.mjs';

const block = (code, { lang = 'ts', above = '' } = {}) => `# Title\n\nText\n${above}\n\`\`\`${lang}\n${code}\n\`\`\`\n`;
/** The findings for one file, as printed. The first line of the code is line 6. */
const check = (text) => checkSnippets({ 'docs/a.md': text }).findings.map((f) => `${f.file}:${f.line}: ${f.message}`);

test('an example may use the library and the usual names without importing them', () => {
  assert.deepEqual(check(block("const other = await loadAvatar({ id: 'A' });\nscene.add(other.scene, avatar.scene);")), []);
});

test('an example may declare or import those names itself', () => {
  assert.deepEqual(check(block("import { Group } from 'three';\nimport { loadAvatar } from 'rocketbox-threejs';\nconst avatar = await loadAvatar('a.glb');\nconst scene = new Group();\nscene.add(avatar.scene);")), []);
});

test('reports an import that does not exist at its line', () => {
  const [finding, ...rest] = check(block("import { Group } from 'three';\nimport { loadAvatars } from 'rocketbox-threejs';"));
  assert.match(finding, /^docs\/a\.md:7: .*no exported member.*'loadAvatars'/);
  assert.deepEqual(rest, []);
});

test('reports an option that does not exist, a wrong type and an unknown name', () => {
  const findings = check(block("animator.play(clip, { fadeIn: 1 });\navatar.setMorph('AK_25_JawOpen', '1');\nnope();"));
  assert.deepEqual(findings.map((f) => f.split(':')[1]), ['6', '7', '8']);
});

test('reports a block that does not parse', () => {
  assert.match(check(block('const a = (;')).join('\n'), /^docs\/a\.md:6: /);
});

test('each block is on its own', () => {
  const [finding] = check(`${block('const mine = 1;')}${block('console.log(mine);')}`);
  assert.match(finding, /^docs\/a\.md:13: Cannot find name 'mine'/);
});

test('signatures are declarations, and the types they name must exist', () => {
  const signatures = [
    'function avatarUrl(ref: AvatarRef): string;',
    'getBone(name: string): Bone | undefined;',
    'dispose(options?: { keepImages?: boolean }): void;',
    'new ClipSet(\n  clips: readonly AnimationClip[],\n);',
    'const HAND: Readonly<Record<Grip, HandGrip>>;',
    'class Face {\n  constructor(avatar: Avatar);\n  readonly avatar: Avatar;\n  update(delta: number): void;\n}',
    "type Hand = 'left' | 'right';",
  ];
  assert.deepEqual(check(signatures.map((s) => block(s)).join('')), []);
  assert.match(check(block('getBone(name: string): Bones;')).join('\n'), /^docs\/a\.md:6: Cannot find name 'Bones'/);
});

test('checks a js block only when it imports the library, and no other language', () => {
  assert.deepEqual(check(block('nope();', { lang: 'js' }) + block('nope();', { lang: 'bash' })), []);
  assert.equal(check(block("import { nope } from 'rocketbox-threejs';", { lang: 'js' })).length, 1);
});

test('takes the long language names, and an import in double quotes', () => {
  assert.match(check(block('nope();', { lang: 'typescript' })).join('\n'), /^docs\/a\.md:6: Cannot find name 'nope'/);
  assert.equal(check(block('import { nope } from "rocketbox-threejs";', { lang: 'js' })).length, 1);
  assert.equal(check(block("import { nope } from 'rocketbox-threejs';", { lang: 'javascript' })).length, 1);
  assert.equal(check(block('import { nope } from "rocketbox-threejs";', { lang: 'javascript' })).length, 1);
  assert.deepEqual(check(block('nope();', { lang: 'javascript' })), []);
});

test('a skipped block is listed with its reason, and needs one', () => {
  const skip = (marker) => checkSnippets({ 'docs/a.md': block('nope();', { above: marker }) });
  assert.deepEqual(skip('<!-- snippet: skip: only a sketch -->'), { findings: [], skipped: [{ file: 'docs/a.md', line: 5, reason: 'only a sketch' }], checked: 0 });
  const { findings, skipped } = skip('<!-- snippet: skip -->');
  assert.match(findings[0].message, /say why/);
  assert.deepEqual(skipped, []);
});
