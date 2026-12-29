// removeEmptyDir on memory (SSD-412, from the acceptance of SSD-411): the emptiness is checked and the folder
// removed in one step, so a file written into the folder is never lost; the root is not removable.
import { describe, expect, it } from 'vitest';
import { MemoryStorage } from '../../src/storage/adapters/memory/memory-storage';
import { codeOf } from '../../src/storage/testing/results';

describe('memory: removeEmptyDir against a write into the folder', () => {
  it('the write first: removeEmptyDir is not_empty and the file stays', async () => {
    const storage = new MemoryStorage({ delayMs: 5 });

    await storage.mkdir('/w');
    await storage.mkdir('/w/d');
    const write = storage.writeText('/w/d/late.txt', 'late');
    const removal = codeOf(storage.removeEmptyDir('/w/d'));

    await write;
    expect(await removal).toBe('not_empty');
    expect(await storage.readText('/w/d/late.txt')).toBe('late');
  });

  it('the removal first: the write that follows fails loudly (not_found), nothing is lost silently', async () => {
    const storage = new MemoryStorage({ delayMs: 5 });

    await storage.mkdir('/w');
    await storage.mkdir('/w/d');
    const removal = codeOf(storage.removeEmptyDir('/w/d'));
    const write = codeOf(storage.writeText('/w/d/late.txt', 'late'));

    expect(await removal).toBe('resolved');
    expect(await write).toBe('not_found');
    expect(await storage.exists('/w/d')).toBe(false);
  });
});

describe('memory: removeEmptyDir of the root', () => {
  it('"/" of an empty storage is io and the storage still works', async () => {
    const storage = new MemoryStorage();

    expect(await codeOf(storage.removeEmptyDir('/'))).toBe('io');
    await storage.mkdir('/after');
    expect(await storage.list('/')).toEqual([{ name: 'after', kind: 'dir' }]);
  });
});
