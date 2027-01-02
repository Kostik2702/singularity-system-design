import type { SchemaOwner } from '@/common/types/storage/projects/contracts/sweep';
import type { ProjectError, ProjectFailure } from '@/common/types/storage/projects/project';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { DOC_PART } from '@/common/constants/model/doc-part';
import { SCHEMA_OWNER } from '@/common/constants/storage/schema-owner';
import { fail } from '@/storage/projects/result';

/**
 * The refusal of a write by what lies at `path`, the place of the schema file: another schema or a
 * contracts file, whoever its owner. `null`: nothing there is kept from a write.
 */
export function refusalOfSheetFile(owner: SchemaOwner, path: string): ProjectError | null {
  const found = { code: PROJECT_ERROR.schemaMismatch, path, foreignAt: DOC_PART.schema };

  if (owner.kind === SCHEMA_OWNER.foreign) {
    return { ...found, schemaId: owner.id };
  }

  if (owner.kind !== SCHEMA_OWNER.unknown || owner.contractsOf === undefined) {
    return null;
  }

  const holds = { name: '', isListed: false };

  return { ...found, schemaId: owner.contractsOf, holds };
}

/** A newer version of the schema found where its file goes is foreign to this window too. */
export function markNewerSheet(failure: ProjectFailure): ProjectFailure {
  const { error } = failure;

  if (error.code !== PROJECT_ERROR.newerVersion) {
    return failure;
  }

  return fail({ ...error, foreignAt: DOC_PART.schema });
}
