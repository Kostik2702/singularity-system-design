import { describe, expect, it } from 'vitest';
import {
  SCHEMA_A,
  SCHEMA_B,
  sheetOf,
} from '@tests/storage/contracts/delete-schema-owner/documents';
import type { World } from '@tests/storage/contracts/delete-schema-owner/world';
import { FOREIGN, STAMP, duringCall, oneCopyOf, openSheet, outcomeOf } from './support';

const TAKEN_BY_OTHER = [[SCHEMA_B[0], SCHEMA_A[1]]] as const;

async function renameOutside(world: World): Promise<void> {
  await world.storage.inner.remove(world.path('a.json'));
  await world.put('moved.json', FOREIGN);
  await world.writeEntries([[SCHEMA_A[0], 'schemas/moved.json'], SCHEMA_B]);
}

async function dropEntry(world: World): Promise<void> {
  await world.put('a.json', FOREIGN);
  await world.writeEntries([SCHEMA_B]);
}

async function giveNameAway(world: World): Promise<void> {
  await world.put('a.json', sheetOf('sch_b'));
  await world.put('a-2.json', FOREIGN);
  await world.writeEntries(TAKEN_BY_OTHER);
}

async function eraseProjectFile(world: World): Promise<void> {
  await world.put('a.json', FOREIGN);
  await world.storage.inner.remove(world.manifest);
}

describe('a foreign version is copied beside every place the sheet goes to', () => {
  it.each([
    ['the file project.json names now', { arrange: renameOutside, stem: 'moved' }],
    ['the previous file of a schema with no entry', { arrange: dropEntry, stem: 'a' }],
    ['the next name when the previous one is taken', { arrange: giveNameAway, stem: 'a-2' }],
    ['the previous file without project.json', { arrange: eraseProjectFile, stem: 'a' }],
  ])('%s', async (_name, { arrange, stem }) => {
    const { world, window } = await openSheet();

    await arrange(world);
    const saved = await window.editAndSave();

    expect(saved.ok).toBe(true);
    expect(await outcomeOf(window, `${stem}.json`)).toEqual(
      oneCopyOf(FOREIGN, `${stem}.${STAMP}.bak.json`),
    );
  });

  it('the next name when the previous one is given away in the middle of the save', async () => {
    const { world, window } = await openSheet();

    const saved = await duringCall(
      world,
      { op: 'writeText', path: world.path('a.json') },
      {
        save: () => window.editAndSave(),
        change: async () => {
          await world.put('a-2.json', FOREIGN);
          await world.writeEntries(TAKEN_BY_OTHER);
        },
      },
    );

    expect(saved.ok).toBe(true);
    expect(await outcomeOf(window, 'a-2.json')).toEqual(
      oneCopyOf(FOREIGN, `a-2.${STAMP}.bak.json`),
    );
  });
});
