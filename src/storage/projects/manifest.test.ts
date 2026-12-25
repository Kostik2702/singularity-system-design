// SSD-860: the root of project.json is that of the disk; only updatedAt and the schema list are the operation's.
import { describe, expect, it } from 'vitest';
import type { ProjectFile } from '../../model';
import { MemoryStorage } from '../adapters/memory/memory-storage';
import { mergeDiskEntries, writeManifest } from './manifest';

const PATH = '/p/project.json';
const entry = { id: 'sch_a', file: 'schemas/a.json', name: 'A' };
const root = (more: object): ProjectFile => ({
  formatVersion: 1,
  id: 'prj_1',
  name: 'Chat',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  schemas: [entry],
  ...more,
});
const NOW = '2026-02-02T00:00:00.000Z';
const mine = root({ updatedAt: NOW, team: 'old', gone: 1 });
const theirs = root({
  name: 'Chat 2',
  createdAt: '2025-05-05T00:00:00.000Z',
  updatedAt: '2030-01-01T00:00:00.000Z',
  team: 'new',
  added: 'yes',
});
const expected = { ...theirs, updatedAt: NOW };

async function write(onDisk: ProjectFile | null) {
  const storage = new MemoryStorage();
  await storage.mkdir('/p');
  if (onDisk !== null) await storage.writeText(PATH, JSON.stringify(onDisk));
  const result = await writeManifest(storage, '/p', mine);
  if (!result.ok) throw new Error(result.error.code);
  return { file: JSON.parse(await storage.readText(PATH)), kept: result.value.manifest };
}

describe('the root of project.json', () => {
  it('mergeDiskEntries takes it from the disk, with updatedAt of the operation', () => {
    expect(mergeDiskEntries(mine, theirs)).toStrictEqual(expected);
  });

  it('writeManifest writes it and returns it: nothing of the old root comes back', async () => {
    const { file, kept } = await write(theirs);
    expect(file).toStrictEqual(expected);
    expect(kept).toStrictEqual(expected);
  });

  it('a missing project.json is written from the manifest of the caller', async () => {
    const { file, kept } = await write(null);
    expect(file).toStrictEqual(mine);
    expect(kept).toStrictEqual(mine);
  });

  it.each(['prj_2', 'PRJ_1'])('the root of the project %s is not taken', async (id) => {
    const other = { ...theirs, id };
    expect(mergeDiskEntries(mine, other)).toStrictEqual(mine);
    const { file, kept } = await write(other);
    expect(file).toStrictEqual(mine);
    expect(kept).toStrictEqual(mine);
  });
});
