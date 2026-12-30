// A contracts file with the id of a live schema, or with no id, stays even when the rule of names is broken. A test
// about the name asks here for a twin with contracts of a schema that is in no project, so only the name keeps it.
// A deletion leaves the contracts of other schemas, so its twin names the deleted schema; the open leaves every file.
import { expect } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project } from '@/common/types/storage/projects/project';
import { StorageError } from '@/storage/errors';
import { deleteSchema, openProject } from '@/storage/projects';

/** A real contracts file of the schema `sch_gone`, which no test puts into a project. */
export const GONE_CONTRACTS =
  '{\n  "formatVersion": 1,\n  "schemaId": "sch_gone",\n  "edges": {}\n}\n';

function textOf(adapter: StorageAdapter, file: string): Promise<string> {
  return adapter.readText(file).catch((error: unknown) => {
    if (error instanceof StorageError && error.code === 'not_found') {
      return 'REMOVED';
    }

    throw error;
  });
}

/** Runs `act` with `twin` at `file`, expects it there after that, puts the old content back. */
async function withTwin(
  adapter: StorageAdapter,
  { file, twin }: { file: string; twin: string },
  act: () => Promise<{ ok: boolean }>,
): Promise<void> {
  const before = await adapter.readBytes(file);

  await adapter.writeText(file, twin);
  expect((await act()).ok).toBe(true);
  expect(await textOf(adapter, file), `the name alone keeps ${file}`).toBe(twin);
  await adapter.writeBytes(file, before);
}

/** The open leaves `file` with the contracts of a schema that is in no project. The project is left as it was. */
export function expectNameKeepsAtOpen(
  adapter: StorageAdapter,
  dir: string,
  file: string,
): Promise<void> {
  return withTwin(adapter, { file, twin: GONE_CONTRACTS }, () => openProject(adapter, dir));
}

/** The deletion of `schemaId` keeps `file` for its name (or `fileId`) alone. The deleted schema is put back. */
export async function expectNameKeepsAtDelete(
  adapter: StorageAdapter,
  project: Project,
  { schemaId, file }: { schemaId: string; file: string },
): Promise<void> {
  const entry = project.manifest.schemas.find((schema) => schema.id === schemaId)!;
  const manifest = adapter.join(project.dir, 'project.json');
  const schemaFile = adapter.join(project.dir, ...entry.file.split('/'));
  const [manifestText, schemaText] = [
    await adapter.readText(manifest),
    await adapter.readText(schemaFile),
  ];
  const own = GONE_CONTRACTS.replace('"sch_gone"', JSON.stringify(schemaId));

  await withTwin(adapter, { file, twin: own }, () => deleteSchema({ adapter, project }, schemaId));
  await adapter.writeText(manifest, manifestText);

  const hasSchemaFile = await adapter.exists(schemaFile);

  if (!hasSchemaFile) {
    await adapter.writeText(schemaFile, schemaText);
  }
}
