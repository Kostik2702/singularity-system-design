import type { SchemaFile } from '../../common/types/model/schema/schema';
import type { StorageAdapter } from '../../common/types/storage/adapter';
import type { FileReadResult, Project } from '../../common/types/storage/project';
import { PROJECT_ERROR } from '../../common/constants/storage/project-error';
import { parseSchemaFile } from '../serialization';
import { lostSchemas, readManifestOnDisk, withLost } from './manifest';
import { fail, readParsed } from './result';
import { locate } from './schema-path';
import { withHolder } from './schema-file';
import { writesInProgress } from './write-queue';

/**
 * Reads and checks a schema file.
 *
 * Storage contract: the read waits for every write of this project that was started before this call (see
 * `openProject`), so a session that opens right after another one closed sees what the closing one wrote.
 * A write started later is not waited for. Other projects are not waited for.
 */
export async function loadSchema(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
): Promise<FileReadResult<SchemaFile>> {
  // taken before the first await: a write queued after this call is not this read's business
  const pending = writesInProgress(adapter, project.dir);
  const located = locate(adapter, project, schemaId);

  if (!located.ok) {
    return located;
  }

  await pending;
  let content: string | undefined;
  const read = await readParsed(adapter, located.value.path, (text) => {
    content = text;

    return parseSchemaFile(text);
  });
  // A save finds the entry by the id inside the file; a mismatch would make it overwrite another schema's file.
  const result =
    read.ok && read.value.id !== schemaId
      ? fail({ code: PROJECT_ERROR.corrupt, path: located.value.path })
      : read;

  if (result.ok) {
    return result;
  }

  // a file of another project is not one to repair or delete: that the folder holds it is told instead (SSD-799)
  const disk = await readManifestOnDisk(adapter, project.dir, project.manifest.id);

  if (!disk.ok && disk.error.code === PROJECT_ERROR.projectMismatch) {
    return disk;
  }

  const manifest = disk.ok ? disk.value : null;
  let told = result;

  if (content !== undefined) {
    const refused = { content: new TextEncoder().encode(content), schemaId };

    told = fail(withHolder(result.error, refused, { manifest: project.manifest, disk: manifest }));
  }

  if (manifest === null) {
    return told;
  }

  // one that was removed from the project is told as that, with every other that is lost (SSD-835)
  const gone = await lostSchemas({ adapter, dir: project.dir }, project.manifest, manifest);

  return withLost(told, gone, schemaId);
}
