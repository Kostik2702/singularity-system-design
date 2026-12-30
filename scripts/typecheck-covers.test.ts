// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findUncheckedFiles } from './typecheck-covers';

const ROOT = path.resolve(import.meta.dirname, '..');
const TYPESCRIPT_FILES = ['*.ts', '*.tsx', '*.mts', '*.cts'];

function trackedFiles(): string[] {
  const listed = execFileSync('git', ['ls-files', '-z', '--', ...TYPESCRIPT_FILES], {
    cwd: ROOT,
    encoding: 'utf8',
  });

  return listed.split('\0').filter((file) => file !== '');
}

describe('the typecheck script of this repository', () => {
  it('sees every TypeScript file of git', async () => {
    const manifest = await readFile(path.join(ROOT, 'package.json'), 'utf8');
    const { scripts } = JSON.parse(manifest) as { scripts: { typecheck: string } };
    const files = trackedFiles();

    const unchecked = findUncheckedFiles(ROOT, scripts.typecheck, files);

    expect(files).toContain('path-aliases.ts');
    expect(unchecked).toEqual([]);
  });
});

describe('findUncheckedFiles', () => {
  const COMMAND = 'tsc --noEmit && tsc --noEmit -p tsconfig.tools.json';
  const TREE: Record<string, string> = {
    'tsconfig.json': '{ "include": ["src"] }',
    'tsconfig.tools.json': '{ "include": ["tools"] }',
    'src/clean.test.ts': '',
    'src/pair.test.ts': '',
    'src/pair.test.tsx': '',
    'tools/build.ts': '',
    'rules/rule.test.ts': '',
  };
  let root = '';

  beforeAll(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'typecheck-covers-'));

    for (const [file, text] of Object.entries(TREE)) {
      await mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await writeFile(path.join(root, file), text);
    }
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('names nothing when each file is in one of the configs', () => {
    const unchecked = findUncheckedFiles(root, COMMAND, ['src/clean.test.ts', 'tools/build.ts']);

    expect(unchecked).toEqual([]);
  });

  it('names the .tsx that hides behind a .ts of the same name', () => {
    const unchecked = findUncheckedFiles(root, COMMAND, ['src/pair.test.ts', 'src/pair.test.tsx']);

    expect(unchecked).toEqual(['src/pair.test.tsx']);
  });

  it('names a file of a folder that no config includes', () => {
    const unchecked = findUncheckedFiles(root, COMMAND, ['tools/build.ts', 'rules/rule.test.ts']);

    expect(unchecked).toEqual(['rules/rule.test.ts']);
  });

  it('refuses a command it cannot read', () => {
    expect(() => findUncheckedFiles(root, 'vue-tsc --noEmit', [])).toThrow('Cannot read');
  });
});
