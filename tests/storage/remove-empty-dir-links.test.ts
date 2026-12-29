// @vitest-environment node
// SSD-419/SSD-423: removeEmptyDir of the node-fs test adapter answers a symbolic link the way the Tauri adapter does.
// Expected codes come from the Tauri chain, not from node-fs-adapter.ts: tauri-storage.ts removeEmptyDir asks the
// fs plugin `exists` (Path::exists, follows links: a dangling link is not there -> not_found) and `stat`
// (std::fs::metadata, follows links: a link to a file is a file -> not_a_directory); a link to a folder passes both
// and reaches remove_entry with emptyOnly, which looks with symlink_metadata, refuses the link as no folder with an
// io error, and the adapter wraps it as `io`. Nothing is removed in any of the three cases.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { StorageError } from '../../src/storage/errors';
import { NodeFsAdapter } from './node-fs-adapter';

const roots: string[] = [];

afterAll(async () => {
  for (const root of roots) {
    await fs.rm(root, { recursive: true, force: true });
  }
});

async function fixture(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ssd423-links-'));

  roots.push(root);
  await fs.mkdir(path.join(root, 'dir'));
  await fs.writeFile(path.join(root, 'file'), 'keep');
  await fs.symlink(path.join(root, 'dir'), path.join(root, 'to-dir'));
  await fs.symlink(path.join(root, 'nowhere'), path.join(root, 'dangling'));
  await fs.symlink(path.join(root, 'file'), path.join(root, 'to-file'));

  return root;
}

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;

    return 'ok';
  } catch (error) {
    return error instanceof StorageError ? error.code : `raw:${String(error)}`;
  }
}

async function isLink(target: string): Promise<boolean> {
  return fs.lstat(target).then(
    (stat) => stat.isSymbolicLink(),
    () => false,
  );
}

describe('node fs removeEmptyDir: symbolic links', () => {
  it('a link to a folder is io, and the link and the folder stay', async () => {
    const root = await fixture();

    expect(await code(new NodeFsAdapter().removeEmptyDir(path.join(root, 'to-dir')))).toBe('io');
    expect(await isLink(path.join(root, 'to-dir'))).toBe(true);
    expect((await fs.stat(path.join(root, 'dir'))).isDirectory()).toBe(true);
  });

  it('a dangling link is not_found, and the link stays', async () => {
    const root = await fixture();

    expect(await code(new NodeFsAdapter().removeEmptyDir(path.join(root, 'dangling')))).toBe(
      'not_found',
    );
    expect(await isLink(path.join(root, 'dangling'))).toBe(true);
  });

  it('a link to a file is not_a_directory, and the link and the file stay', async () => {
    const root = await fixture();

    expect(await code(new NodeFsAdapter().removeEmptyDir(path.join(root, 'to-file')))).toBe(
      'not_a_directory',
    );
    expect(await isLink(path.join(root, 'to-file'))).toBe(true);
    expect(await fs.readFile(path.join(root, 'file'), 'utf8')).toBe('keep');
  });

  // The controls: the same adapter and fixture without links give the codes of the contract.
  it('controls: an empty folder goes, a file is not_a_directory, a missing path and a path below a file are not_found', async () => {
    const root = await fixture();
    const adapter = new NodeFsAdapter();

    expect(await code(adapter.removeEmptyDir(path.join(root, 'dir')))).toBe('ok');
    expect(await code(fs.stat(path.join(root, 'dir')))).not.toBe('ok');
    expect(await code(adapter.removeEmptyDir(path.join(root, 'file')))).toBe('not_a_directory');
    expect(await code(adapter.removeEmptyDir(path.join(root, 'nope')))).toBe('not_found');
    expect(await code(adapter.removeEmptyDir(path.join(root, 'file', 'below')))).toBe('not_found');
    expect(await fs.readFile(path.join(root, 'file'), 'utf8')).toBe('keep');
  });
});
