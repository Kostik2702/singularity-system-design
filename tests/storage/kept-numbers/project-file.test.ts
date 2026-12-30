// @vitest-environment node
// `project.json` keeps its numbers at every write, those of the disk and of the memory of a window alike.
import { describe, expect, it } from 'vitest';
import type { Project } from '@/common/types/storage/projects/project';
import {
  contractsFileOf,
  createSchema,
  deleteSchema,
  renameSchema,
  saveContracts,
  saveSchema,
  setAsideContracts,
} from '@/storage/projects';
import { parseSchemaFile } from '@/storage/serialization';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { normalize, BIG, pretty, docOf } from './documents';
import {
  AT,
  type Entry,
  entryOf,
  manifestOf,
  openWorld,
  type World,
  renameNodeC,
  renamedNodeC,
} from './world';

describe('project.json keeps the numbers at every write', () => {
  const contracts = (id: string) => ({ formatVersion: 1, schemaId: id, edges: {} }) as never;
  const CASES: [
    string,
    (world: World, project: Project) => Promise<{ ok: boolean }>,
    (world: World, list: Entry[]) => RawRecord[],
  ][] = [
    [
      'a schema is created',
      (world, project) => createSchema({ adapter: world.storage, project }, 'Gamma'),
      (world, list) => [world.firstEntry, world.secondEntry, { ...list[2]!, updatedAt: AT }],
    ],
    [
      'Alpha is changed and saved',
      async (world, project) => {
        const read = parseSchemaFile(world.text);

        if (!read.ok) {
          throw new Error('not read');
        }

        return saveSchema({ adapter: world.storage, project }, read.data);
      },
      (world) => [world.firstEntry, world.secondEntry],
    ],
    [
      'Alpha is renamed',
      (world, project) =>
        renameSchema(
          { adapter: world.storage, project },
          { schemaId: world.firstEntry.id, name: 'A2' },
        ),
      (world) => [{ ...world.firstEntry, name: 'A2' }, world.secondEntry],
    ],
    [
      'Alpha is removed',
      (world, project) => deleteSchema({ adapter: world.storage, project }, world.firstEntry.id),
      (world) => [world.secondEntry],
    ],
    [
      'contracts of Alpha are saved',
      (world, project) =>
        saveContracts(
          { adapter: world.storage, project },
          {
            schemaId: world.firstEntry.id,
            doc: contracts(world.firstEntry.id),
            base: { kind: 'absent' } as never,
          },
        ),
      (world) => [world.firstEntry, world.secondEntry],
    ],
    [
      '"Start over" at a damaged contracts file',
      async (world, project) => {
        await world.storage.writeText(
          world.storage.join(world.dir, contractsFileOf(world.firstEntry.file)),
          '{bad',
        );

        return setAsideContracts({ adapter: world.storage, project }, world.firstEntry.id);
      },
      (world) => [world.firstEntry, world.secondEntry],
    ],
  ];

  it.each(CASES)('%s', async (_name, act, entries) => {
    const world = await openWorld();
    const result = await act(world, await world.open());

    expect(result.ok).toBe(true);
    const text = await world.disk(world.manifestPath);

    expect(text).not.toBe(world.manifest); // The control: the file was written
    const list = (JSON.parse(text) as { schemas: Entry[] }).schemas;

    await world.expectManifest(...entries(world, list));
  });
});

it('the numbers of the disk and of the memory of the window meet in one project.json', async () => {
  const world = await openWorld();
  const gamma = {
    ...entryOf({ id: 'g', file: 'schemas/g.json', name: 'G' }),
    ticket: normalize('1e-400'),
  };
  const beta = { ...world.secondEntry, ticket: normalize('-0') };
  const alpha = { ...world.firstEntry, name: 'Old', ticket: normalize(BIG) };

  await world.storage.writeText(
    world.manifestPath,
    pretty(manifestOf(world.projectId, [gamma, beta, alpha] as Entry[])),
  );
  await world.storage.writeText(
    world.storage.join(world.dir, gamma.file),
    pretty(docOf('g', [], 'G')),
  );
  renameNodeC(world, 'C2');
  await world.save();
  expect(await world.disk()).toBe(renamedNodeC(world.text, 'C2'));
  await world.expectManifest(gamma, beta, { ...alpha, name: 'Alpha' });
});
