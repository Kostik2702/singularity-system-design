import type { ProjectError } from '@/common/types/storage/project';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { ProjectOpError } from '@/features/editor/screen/errors';

/** A refused write of the sheet; the writer of the persistence reads the flags by name. */
export class SchemaWriteError extends ProjectOpError {
  readonly schemaWritten: boolean;
  readonly schemaMoved: boolean;
  readonly schemaLost: boolean;
  readonly foreignProject: boolean;
  readonly sheetKept: boolean;

  constructor(error: ProjectError) {
    super(error);
    this.schemaWritten = error.schemaWritten === true;
    this.schemaMoved = error.schemaMoved === true;
    this.schemaLost = error.schemaLost === true;
    this.foreignProject = error.code === PROJECT_ERROR.projectMismatch;
    this.sheetKept = error.sheetKept === true;
  }
}
