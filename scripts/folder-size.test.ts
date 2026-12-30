// @vitest-environment node
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '..');
const SOURCE_LIMIT = 20;
const TEST_LIMIT = 40;
const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
/** Tests and their data, galleries and the entry of a folder do not count: they follow the code. */
const BESIDE_CODE =
  /(?:^|\/)(?:[^/]*\.test\.[^/]*|test-support\.[^/]*|[^/]*\.fixture\.[^/]*|fixtures[^/]*|[^/]*\.gallery\.tsx|index\.ts)$/;

function limitOf(file: string): number | null {
  if (file.startsWith('src/')) {
    return CODE.test(file) && !BESIDE_CODE.test(file) ? SOURCE_LIMIT : null;
  }

  return file.startsWith('tests/') && !file.startsWith('tests/fixtures/') ? TEST_LIMIT : null;
}

/** The folders of `src/**` and `tests/**` that hold too many files of their own. */
function findCrowdedFolders(files: string[]): string[] {
  const folders = new Map<string, { count: number; limit: number }>();

  for (const file of files) {
    const limit = limitOf(file);

    if (limit !== null) {
      const folder = path.posix.dirname(file);
      const count = (folders.get(folder)?.count ?? 0) + 1;

      folders.set(folder, { count, limit });
    }
  }

  return [...folders]
    .filter(([, { count, limit }]) => count > limit)
    .map(([folder, { count, limit }]) => `${folder}: ${count} files, the limit is ${limit}`);
}

function trackedFiles(): string[] {
  const listed = execFileSync('git', ['ls-files', '-z', '--', 'src', 'tests'], {
    cwd: ROOT,
    encoding: 'utf8',
  });

  return listed.split('\0').filter((file) => file !== '');
}

function filesIn(folder: string, count: number, extension = 'ts'): string[] {
  return Array.from({ length: count }, (_, index) => `${folder}/part-${index}.${extension}`);
}

describe('the folders of this repository', () => {
  it('keep the number of files under the limit', () => {
    const files = trackedFiles();

    const crowded = findCrowdedFolders(files);

    expect(files).toContain('src/app/main.tsx');
    expect(crowded).toEqual([]);
  });
});

describe('findCrowdedFolders', () => {
  it('lets a folder of src hold 20 files of code', () => {
    const files = filesIn('src/a', 20);

    const crowded = findCrowdedFolders(files);

    expect(crowded).toEqual([]);
  });

  it('names a folder of src with the 21st file of code', () => {
    const files = filesIn('src/a', 21, 'tsx');

    const crowded = findCrowdedFolders(files);

    expect(crowded).toEqual(['src/a: 21 files, the limit is 20']);
  });

  it('does not count in src what stands beside the code', () => {
    const beside = [
      'a.test.ts',
      'a.test.tsx',
      'test-support.tsx',
      'a.fixture.ts',
      'fixtures-dom.tsx',
      'button.gallery.tsx',
      'index.ts',
      'styles.css',
    ];
    const files = [...filesIn('src/a', 20), ...beside.map((name) => `src/a/${name}`)];

    const crowded = findCrowdedFolders(files);

    expect(crowded).toEqual([]);
  });

  it('counts the folders one by one', () => {
    const files = [...filesIn('src/a', 20), ...filesIn('src/a/b', 20)];

    const crowded = findCrowdedFolders(files);

    expect(crowded).toEqual([]);
  });

  it('lets a folder of tests hold 40 files of any kind', () => {
    const files = [...filesIn('tests/a', 39), 'tests/a/TEST-CASES.md'];

    const crowded = findCrowdedFolders(files);

    expect(crowded).toEqual([]);
  });

  it('names a folder of tests with the 41st file', () => {
    const files = [...filesIn('tests/a', 40, 'test.ts'), 'tests/a/TEST-CASES.md'];

    const crowded = findCrowdedFolders(files);

    expect(crowded).toEqual(['tests/a: 41 files, the limit is 40']);
  });

  it('leaves the fixtures of tests and the folders outside alone', () => {
    const files = [...filesIn('tests/fixtures/format', 41), ...filesIn('scripts', 41)];

    const crowded = findCrowdedFolders(files);

    expect(crowded).toEqual([]);
  });
});
