import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { ContractsBase } from '@/common/types/storage/projects/contracts/contracts';
import type { Project } from '@/common/types/storage/projects/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { serializeContracts } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { saveContracts } from '@/storage/projects/contracts/contracts';
import { createProject, createSchema } from '@/storage/projects/projects';
import { readBase } from '@/storage/testing/contracts-base';

export const DIR = '/projects/chat-app';
export const MANIFEST = `${DIR}/project.json`;
export const SCHEMAS = `${DIR}/schemas`;
export const X_FILE = `${SCHEMAS}/x.json`;
export const CONTRACTS_PATH = `${SCHEMAS}/x.contracts.json`;
const CONTRACTS_PATH_Z = `${SCHEMAS}/z.contracts.json`;

type Storage = ScriptedStorage<MemoryStorage>;
type Entry = Project['manifest']['schemas'][number];

export function docOf(schemaId: string, path = '/a'): ContractsFile {
  return {
    formatVersion: 1,
    schemaId,
    edges: { e_1: [{ id: 'c_1', form: 'http', method: 'GET', path }] },
  };
}

export interface World {
  storage: Storage;
  project: Project;
  schemaX: SchemaFile;
  schemaZ: SchemaFile;
  /** What a window that read the contracts of X knows of their file. */
  base: ContractsBase;
}

export async function createWorld(): Promise<World> {
  const storage = new ScriptedStorage(new MemoryStorage());
  const empty = unwrap(await createProject(storage, { root: '/projects', name: 'Chat App' }));
  const first = unwrap(await createSchema({ adapter: storage, project: empty }, 'X'));
  const second = unwrap(await createSchema({ adapter: storage, project: first.project }, 'Z'));

  await storage.writeText(CONTRACTS_PATH, serializeContracts(docOf(first.schema.id)));
  await storage.writeText(CONTRACTS_PATH_Z, serializeContracts(docOf(second.schema.id, '/z')));
  const base = await readBase(storage, second.project, first.schema.id);

  storage.log.length = 0;

  return { storage, project: second.project, schemaX: first.schema, schemaZ: second.schema, base };
}

export async function entries({ storage }: World): Promise<Entry[]> {
  return (JSON.parse(await storage.inner.readText(MANIFEST)) as Project['manifest']).schemas;
}

export async function ids(world: World): Promise<string[]> {
  return (await entries(world)).map((entry) => entry.id);
}

export async function dropEntry(world: World, id = world.schemaX.id): Promise<void> {
  const raw = JSON.parse(await world.storage.inner.readText(MANIFEST)) as Project['manifest'];
  const schemas = raw.schemas.filter((entry) => entry.id !== id);

  await world.storage.inner.writeText(MANIFEST, JSON.stringify({ ...raw, schemas }));
}

interface Hook {
  op: 'readText' | 'writeText';
  path: string;
  calls: number[];
}

/** Runs `act` right before each of the calls number `calls` of `op` on `path`. */
export function before(
  { storage }: World,
  { op, path, calls }: Hook,
  act: () => Promise<void>,
): void {
  const real = storage[op].bind(storage) as (path: string, text?: string) => Promise<unknown>;
  let seen = 0;

  storage[op] = (async (called: string, text?: string) => {
    if (called === path && calls.includes(++seen)) {
      await act();
    }

    return real(called, text);
  }) as never;
}

/** Right after the contracts were written: before the read of `project.json` that stamps them. */
export function afterContracts(world: World, act: () => Promise<void>, calls = [2]): void {
  before(world, { op: 'readText', path: MANIFEST, calls }, act);
}

export async function copies(world: World): Promise<string[]> {
  return (await world.storage.inner.list(SCHEMAS))
    .map((entry) => entry.name)
    .filter((name) => name.endsWith('.bak.json'));
}

export function save(world: World, base: ContractsBase = world.base, path = '/new') {
  return saveContracts(
    { adapter: world.storage, project: world.project },
    { schemaId: world.schemaX.id, doc: docOf(world.schemaX.id, path), base },
  );
}
