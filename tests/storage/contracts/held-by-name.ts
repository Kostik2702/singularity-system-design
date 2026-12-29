// SSD-779: since SSD-769 the `schemaId` inside a contracts file keeps it too, so a file with the id of a live schema (or
// with no id at all) stays even when the rule of the name (`pathKey`, 3.2.2) is broken. A test that is about the name asks
// here for its twin: the same project and the same path with the contracts of a schema that is in no project. Then nothing
// but the name (or the `fileId`) keeps the file. SSD-804: a deletion leaves the contracts of every other schema, so its
// twin names the deleted schema itself, whose contracts go unless the name keeps them; the open leaves every file.
import { expect } from 'vitest';
import type { StorageAdapter } from '../../../src/common/types/storage/adapter';
import type { Project } from '../../../src/common/types/storage/project';
import { StorageError } from '../../../src/storage/errors';
import { deleteSchema, openProject } from '../../../src/storage/projects';

/** A real contracts file of the schema `sch_gone`, which no test puts into a project. */
export const GONE_CONTRACTS =
  '{\n  "formatVersion": 1,\n  "schemaId": "sch_gone",\n  "edges": {}\n}\n';

const textOf = (adapter: StorageAdapter, file: string): Promise<string> =>
  adapter.readText(file).catch((error: unknown) => {
    if (error instanceof StorageError && error.code === 'not_found') {
      return 'REMOVED';
    }

    throw error;
  });

/** Runs `act` with `twin` at `file`, expects it there after that, puts the old content back. */
async function withTwin(
  adapter: StorageAdapter,
  file: string,
  twin: string,
  act: () => Promise<{ ok: boolean }>,
): Promise<void> {
  const before = await adapter.readBytes(file);

  await adapter.writeText(file, twin);
  expect((await act()).ok).toBe(true);
  expect(await textOf(adapter, file), `the name alone keeps ${file}`).toBe(twin);
  await adapter.writeBytes(file, before);
}

/** The open leaves `file` with the contracts of a schema that is in no project. The project is left as it was. */
export const expectNameKeepsAtOpen = (
  adapter: StorageAdapter,
  dir: string,
  file: string,
): Promise<void> => withTwin(adapter, file, GONE_CONTRACTS, () => openProject(adapter, dir));

/** The deletion of `schemaId` keeps `file` for its name (or `fileId`) alone. The deleted schema is put back. */
export async function expectNameKeepsAtDelete(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
  file: string,
): Promise<void> {
  const entry = project.manifest.schemas.find((schema) => schema.id === schemaId)!;
  const manifest = adapter.join(project.dir, 'project.json');
  const schemaFile = adapter.join(project.dir, ...entry.file.split('/'));
  const [manifestText, schemaText] = [
    await adapter.readText(manifest),
    await adapter.readText(schemaFile),
  ];
  const own = GONE_CONTRACTS.replace('"sch_gone"', JSON.stringify(schemaId));

  await withTwin(adapter, file, own, () => deleteSchema(adapter, project, schemaId));
  await adapter.writeText(manifest, manifestText);

  if (!(await adapter.exists(schemaFile))) {
    await adapter.writeText(schemaFile, schemaText);
  }
}
