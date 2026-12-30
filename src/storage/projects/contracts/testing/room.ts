import { expect } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project, ProjectResult } from '@/common/types/storage/projects/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { serializeContracts } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage, createScriptedStorage } from '@/storage/testing/scripted-storage';
import { FIRST_DAY, clockAt } from '@/storage/testing/clock';
import { createProject, createSchema } from '@/storage/projects/projects';

export const ROOT = '/projects';
export const DIR = '/projects/chat-app';
export const SCHEMAS = `${DIR}/schemas`;
export const STAMP = '20261218T102030Z';
export const RETRY_TIME = '2026-12-18T10:20:45.000Z';

export interface Fixture {
  storage: ScriptedStorage<MemoryStorage>;
  project: Project;
  schema: SchemaFile;
  contractsPath: string;
}

/** A project with one schema "Orders" (file `schemas/orders.json`). */
export async function setup(): Promise<Fixture> {
  const storage = createScriptedStorage();
  const created = unwrap(
    await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY)),
  );
  const { project, schema } = unwrap(
    await createSchema({ adapter: storage, project: created }, 'Orders', clockAt(FIRST_DAY)),
  );

  expect(project.manifest.schemas[0]!.file).toBe('schemas/orders.json');
  storage.log.length = 0;

  return { storage, project, schema, contractsPath: `${SCHEMAS}/orders.contracts.json` };
}

export function docOf(schemaId: string, edges: Record<string, unknown[]> = {}): ContractsFile {
  return {
    formatVersion: 1,
    schemaId,
    edges: { e_1: [{ id: 'c_1', form: 'http', method: 'GET', path: '/a' }], ...edges },
  };
}

export function textOf(doc: ContractsFile): string {
  return serializeContracts(doc);
}

export function put(storage: StorageAdapter, path: string, text: string): Promise<void> {
  return storage.writeText(path, text);
}

/**
 * A write is checked against the entries on disk, so it reads `project.json`; the rest of the log is what a test looks
 * at.
 */
export function withoutManifestRead(storage: ScriptedStorage): ScriptedStorage['log'] {
  return storage.log.filter(
    (call) => !(call.op === 'readText' && call.path === `${DIR}/project.json`),
  );
}

export async function names(storage: StorageAdapter, dir = SCHEMAS): Promise<string[]> {
  return (await storage.list(dir)).map((entry) => entry.name);
}

export function withSchemas(project: Project, schemas: Project['manifest']['schemas']): Project {
  return {
    ...project,
    manifest: { ...project.manifest, schemas },
  };
}

/** `project.json` says what the project in memory says: an entry only in memory is one deleted elsewhere. */
export async function onDiskToo(storage: StorageAdapter, project: Project): Promise<void> {
  return storage.writeText(`${DIR}/project.json`, JSON.stringify(project.manifest));
}

export function errorOf(result: ProjectResult<unknown>) {
  if (result.ok) {
    throw new Error(`expected an error, got ${JSON.stringify(result.value)}`);
  }

  return result.error;
}
