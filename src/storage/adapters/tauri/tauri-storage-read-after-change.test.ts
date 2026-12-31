import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fake, fsModule } from './fake-plugin-fs';
import { createTauriStorage } from './tauri-storage';

vi.mock('@tauri-apps/plugin-fs', async () => (await import('./fake-plugin-fs')).fsModule);

const plainStat = fsModule.stat.getMockImplementation();

// The fake disk has no inodes: without them `fileId` answers null for every file
function giveInodes(): void {
  fsModule.stat.mockImplementation(async (path) => {
    const info = await plainStat?.(path);

    if (info === undefined) {
      throw new Error('the fake stat has no implementation');
    }

    return { ...info, dev: 1, ino: 7 };
  });
}

describe('tauri storage: a read sees a change called before it and not awaited', () => {
  const storage = createTauriStorage();

  beforeEach(() => fake.reset());

  afterEach(() => {
    if (plainStat !== undefined) {
      fsModule.stat.mockImplementation(plainStat);
    }
  });

  it('list of a folder whose creation is still going on', async () => {
    const made = storage.mkdir('/work/new');

    const listed = storage.list('/work/new');

    await expect(listed).resolves.toEqual([]);
    await made;
  });

  it('exists of a file whose write is still going on', async () => {
    const written = storage.writeText('/work/a.txt', 'x');

    const found = storage.exists('/work/a.txt');

    await expect(found).resolves.toBe(true);
    await written;
  });

  it('fileId of a file whose write is still going on', async () => {
    giveInodes();
    const written = storage.writeText('/work/a.txt', 'x');

    const id = storage.fileId?.('/work/a.txt');

    await expect(id).resolves.toBe('1:7');
    await written;
  });

  it('fileMark of a file whose write is still going on', async () => {
    await storage.writeText('/work/a.txt', 'x');
    const before = await storage.fileMark?.('/work/a.txt');
    const written = storage.writeText('/work/a.txt', 'x');

    const after = await storage.fileMark?.('/work/a.txt');

    expect(after).toEqual(expect.any(String));
    expect(after).not.toBe(before);
    await written;
  });
});
