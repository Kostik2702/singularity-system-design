// @vitest-environment node
// removeEmptyDir on memory and on a real disk answers alike (SSD-412, from the acceptance of SSD-411): a path
// below a file is not_found (Q2: the path is not there, the file is no folder it could be in), a trailing slash
// is the same folder, names that are keys of Object.prototype are plain names.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { MemoryStorage } from '../../src/storage/adapters/memory/memory-storage';
import { codeOf } from '../../src/storage/testing/results';
import { NodeFsAdapter } from './node-fs-adapter';

const roots: string[] = [];

afterAll(async () => {
  for (const root of roots) {
    await fs.rm(root, { recursive: true, force: true });
  }
});

async function backends() {
  const memory = new MemoryStorage();

  await memory.mkdir('/r');
  const disk = await fs.mkdtemp(path.join(os.tmpdir(), 'remove-empty-dir-'));

  roots.push(disk);

  return [
    {
      name: 'memory',
      storage: memory,
      root: '/r',
      join: (...parts: string[]) => memory.join(...parts),
    },
    {
      name: 'disk',
      storage: new NodeFsAdapter(),
      root: disk,
      join: (...parts: string[]) => path.join(...parts),
    },
  ];
}

describe('removeEmptyDir: memory and disk agree', () => {
  it('a path below a file is not_found, and the file stays', async () => {
    for (const { name, storage, root, join } of await backends()) {
      await storage.writeText(join(root, 'f'), 'keep');
      expect(await codeOf(storage.removeEmptyDir(join(root, 'f', 'x'))), name).toBe('not_found');
      expect(await codeOf(storage.removeEmptyDir(join(root, 'f', 'x', 'y'))), name).toBe(
        'not_found',
      );
      expect(await storage.readText(join(root, 'f')), name).toBe('keep');
    }
  });

  it('a file itself is still not_a_directory', async () => {
    for (const { name, storage, root, join } of await backends()) {
      await storage.writeText(join(root, 'f'), 'keep');
      expect(await codeOf(storage.removeEmptyDir(join(root, 'f'))), name).toBe('not_a_directory');
      expect(await storage.readText(join(root, 'f')), name).toBe('keep');
    }
  });

  it('a trailing slash and the names of Object.prototype give the same codes and the same state', async () => {
    const seen: Record<string, string[]> = {};

    for (const { name, storage, root, join } of await backends()) {
      await storage.mkdir(join(root, 'd'));
      const slash = await codeOf(storage.removeEmptyDir(`${join(root, 'd')}/`));
      const outcome = [`slash=${slash}/${String(!(await storage.exists(join(root, 'd'))))}`];

      for (const key of ['constructor', '__proto__', 'toString']) {
        await storage.mkdir(join(root, key));
        const code = await codeOf(storage.removeEmptyDir(join(root, key)));

        outcome.push(`${key}:${code}:${String(await storage.exists(join(root, key)))}`);
      }

      seen[name] = outcome;
    }

    expect(seen['disk']).toEqual(seen['memory']);
    expect(seen['memory']).toEqual([
      'slash=resolved/true',
      'constructor:resolved:false',
      '__proto__:resolved:false',
      'toString:resolved:false',
    ]);
  });
});
