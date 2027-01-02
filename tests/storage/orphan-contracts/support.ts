// What lies under the two names of a deleted schema, put there past the application, and what became of it. Whose the
// file is, and its fate, are typed from the requirement beside the bytes, never read from them.
import type { KeptFile } from '@/common/types/storage/projects/project';
import { deleteSchema } from '@/storage/projects';
import { isNamedByOwnId } from '@/storage/projects/contracts/sweep';
import { unwrap } from '@/storage/testing/results';
import type { ManifestPair } from '@tests/storage/contracts/support';
import {
  type Content,
  SCHEMA_B,
  bytesOf,
  hex,
  sheetOf,
} from '@tests/storage/contracts/delete-schema-owner/documents';
import {
  type Kind,
  type World,
  at,
  createWorld,
  MemoryWithIds,
} from '@tests/storage/contracts/delete-schema-owner/world';
import { ID_A } from './contents';

/** Why the application cannot read the file under the name of the sheet, or may not, or cannot remove it. */
export type Obstacle =
  | 'the read fails'
  | 'the removal fails'
  | 'a folder with a file inside'
  | 'B holds the path as A.json'
  | 'B holds the same file by its id';

/** `ordinary`, then the two ways to "only what is of this schema". */
export type Mode = 'ordinary' | 'the entry is gone already' | 'the name is made of the id';
export const OWN_ONLY: Mode[] = ['the entry is gone already', 'the name is made of the id'];

export type Fate = 'stays' | 'goes' | 'absent' | 'changed';

export interface Deletion {
  sheet: Content | null;
  contracts: Content | null;
  mode?: Mode;
  obstacle?: Obstacle;
  isContractsReadFailing?: boolean;
  idA?: string;
  kind?: Kind;
}

export interface Deleted {
  world: World;
  /** What became of the file under the name of the sheet and of the one under the name of the contracts. */
  fate: { sheet: Fate; contracts: Fate };
  /** The names that were not there before, a copy among them. */
  extra: string[];
  kept: KeptFile[];
  /** The names of the two files of A. */
  sheetName: string;
  contractsName: string;
}

const OWN_FILE = 'schemas/a-sch-a.json';

function fileOfDeleted(mode: Mode): string {
  if (mode !== 'the name is made of the id') {
    return 'schemas/a.json';
  }

  if (!isNamedByOwnId({ id: ID_A, file: OWN_FILE })) {
    throw new Error(`${OWN_FILE} is not a name made of the id`);
  }

  return OWN_FILE;
}

function entryOfOther(sheetName: string, obstacle?: Obstacle): ManifestPair {
  return obstacle === 'B holds the path as A.json'
    ? ['sch_b', `schemas/${sheetName.replace(/^a/, 'A')}`]
    : SCHEMA_B;
}

async function hinder(world: World, name: string, obstacle?: Obstacle): Promise<void> {
  const path = world.path(name);

  if (obstacle === 'the read fails') {
    world.storage.failOn('readBytes', { match: path, times: Infinity });
  }

  if (obstacle === 'the removal fails') {
    world.storage.failOn('remove', { match: path, times: Infinity });
  }

  if (obstacle === 'a folder with a file inside') {
    await world.storage.inner.remove(path);
    await world.storage.inner.mkdir(path);
    await world.storage.inner.writeText(world.storage.join(path, 'keep.txt'), 'keep');
  }

  if (obstacle === 'B holds the same file by its id') {
    (world.storage.inner as MemoryWithIds).sameAs.set(path, world.path('b.json'));
  }
}

async function fateOf(world: World, name: string, content: Content | null): Promise<Fate> {
  const names = await world.names();
  const isThere = names.includes(name);

  if (content === null) {
    return isThere ? 'changed' : 'absent';
  }

  if (!isThere) {
    return 'goes';
  }

  const bytes = await world.storage.inner.readBytes(world.path(name));

  return hex(bytes) === hex(bytesOf(content)) ? 'stays' : 'changed';
}

async function folderFate(world: World, name: string): Promise<Fate> {
  const inside = world.storage.join(world.path(name), 'keep.txt');
  const isThere = await world.storage.inner.exists(inside);

  return isThere ? 'stays' : 'goes';
}

/** Deletes A, under whose two names `sheet` and `contracts` lie; B is another schema of the project. */
export async function runDeletion(deletion: Deletion): Promise<Deleted> {
  const { sheet, contracts, mode = 'ordinary', obstacle, idA = ID_A } = deletion;
  const fileA = fileOfDeleted(mode);
  const sheetName = fileA.replace('schemas/', '');
  const contractsName = sheetName.replace('.json', '.contracts.json');
  const entryB = entryOfOther(sheetName, obstacle);
  const files: Record<string, Content> = { 'b.json': sheetOf('sch_b') };

  for (const [name, content] of [
    [sheetName, sheet],
    [contractsName, contracts],
  ] as const) {
    if (content !== null) {
      files[name] = content;
    }
  }

  const world = await createWorld(
    deletion.kind ?? 'memory, an id for every file',
    [[idA, fileA], entryB],
    files,
  );
  const project = await world.inMemory();

  await hinder(world, sheetName, obstacle);

  if (deletion.isContractsReadFailing) {
    world.storage.failOn('readBytes', { match: world.path(contractsName), times: Infinity });
  }

  if (mode === 'the entry is gone already') {
    await world.writeEntries([entryB]);
  }

  const before = await world.names();
  const kept: KeptFile[] = [];

  world.storage.log.length = 0;
  unwrap(
    await deleteSchema({ adapter: world.storage, project }, idA, {
      ...at,
      onKept: (file) => kept.push(file),
    }),
  );

  const isFolder = obstacle === 'a folder with a file inside';

  return {
    world,
    fate: {
      sheet: isFolder ? await folderFate(world, sheetName) : await fateOf(world, sheetName, sheet),
      contracts: await fateOf(world, contractsName, contracts),
    },
    extra: (await world.names()).filter((name) => !before.includes(name)),
    kept,
    sheetName,
    contractsName,
  };
}
