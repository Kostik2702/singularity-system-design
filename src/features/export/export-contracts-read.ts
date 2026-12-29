// The contracts of a schema for the Markdown export: read, or refused with the reason.
import type { ContractsReadFailure } from '../../common/types/features/export/export-files';
import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type { ProjectSchemaEntry } from '../../common/types/model/schema/project-file';
import type { SchemaFile } from '../../common/types/model/schema/schema';
import type { StorageAdapter } from '../../common/types/storage/adapter';
import type { Project, ProjectError, ProjectResult } from '../../common/types/storage/project';
import { PROJECT_ERROR } from '../../common/constants/storage/project-error';
import { CONTRACTS_READ_FAILURE } from '../../common/constants/editor/contracts-read-failure';
import { CONTRACTS_OWNERSHIP } from '../../common/constants/storage/contracts-ownership';
import { EXPORT_STAGE } from '../../common/constants/features/export-stage';
import { ensureContractsNamespace } from '../../i18n';
import { contractCount } from '../../model/contracts/light';
import { contractsFileOf, loadContracts } from '../../storage/projects';
import { ExportError } from './export-error';

/** Why a contracts read failed, in the words of the export error. */
function readFailureOf(code: ProjectError['code']): ContractsReadFailure {
  switch (code) {
    case PROJECT_ERROR.notFound:
      return CONTRACTS_READ_FAILURE.missing;
    case PROJECT_ERROR.corrupt:
    case PROJECT_ERROR.newerVersion:
      return code;
    case PROJECT_ERROR.schemaMismatch:
      return CONTRACTS_READ_FAILURE.foreign;
    case PROJECT_ERROR.contractsPathConflict:
      return CONTRACTS_READ_FAILURE.conflict;
    default:
      return CONTRACTS_READ_FAILURE.io;
  }
}

/**
 * The contracts of a schema that is not open, read from disk around any store (3.6): `null` when the schema
 * has none and the index promises none. The same outcomes as `Session.contracts.readForExport`.
 */
export async function readContractsOf(
  storage: StorageAdapter,
  project: Project,
  schema: SchemaFile,
  path: string,
): Promise<ProjectResult<ContractsFile | null>> {
  const loaded = await loadContracts(storage, project, schema.id);

  if (!loaded.ok) {
    return loaded;
  }

  const found = loaded.value;

  if (found.kind === CONTRACTS_OWNERSHIP.ours) {
    return { ok: true, value: found.doc };
  }

  if (found.kind === CONTRACTS_OWNERSHIP.foreign) {
    return {
      ok: false,
      error: { code: PROJECT_ERROR.schemaMismatch, path, schemaId: found.ownerId },
    };
  }

  // absent, or the file of a deleted schema: no contracts, unless the schema says there should be some
  const promised = schema.edges.some((edge) => contractCount(edge) > 0);

  return promised
    ? { ok: false, error: { code: PROJECT_ERROR.notFound, path } }
    : { ok: true, value: null };
}

/** Loads the strings of the contracts view; a chunk that does not come is an `ExportError` of kind `load`. */
async function contractsNamespaceOrFail(path: string): Promise<void> {
  try {
    await ensureContractsNamespace();
  } catch (cause) {
    throw new ExportError(EXPORT_STAGE.load, path, cause);
  }
}

/** The contracts of the schema, or the `ExportError` that says which file was not read and why (В-6). */
export async function contractsOrFail(
  read: () => Promise<ProjectResult<ContractsFile | null>>,
  storage: StorageAdapter,
  project: Project,
  entry: ProjectSchemaEntry,
  schemaName: string,
): Promise<ContractsFile | null> {
  let result: ProjectResult<ContractsFile | null>;

  try {
    result = await read();
  } catch (cause) {
    // a chunk of the storage that does not come is an error of the read, like any other
    const path = storage.join(project.dir, contractsFileOf(entry.file));

    await contractsNamespaceOrFail(path);

    throw new ExportError(EXPORT_STAGE.read, path, cause, {
      reason: CONTRACTS_READ_FAILURE.io,
      schemaName,
    });
  }

  if (result.ok) {
    return result.value;
  }

  // the dialog words a failed read in the `contracts` namespace, which the export no longer loads up front
  await contractsNamespaceOrFail(result.error.path);

  throw new ExportError(EXPORT_STAGE.read, result.error.path, undefined, {
    reason: readFailureOf(result.error.code),
    schemaName,
  });
}
