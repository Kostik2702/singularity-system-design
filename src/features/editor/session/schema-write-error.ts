import type { ProjectError } from '@/common/types/storage/projects/project';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { DOC_PART } from '@/common/constants/model/doc-part';
import { ProjectOpError } from '@/features/editor/screen/errors';

/** The writer of the persistence reads the flags by name. */
export class SchemaWriteError extends ProjectOpError {
  readonly isSchemaWritten: boolean;
  readonly hasSchemaMoved: boolean;
  readonly isSchemaLost: boolean;
  readonly isForeignProject: boolean;
  readonly isSheetKept: boolean;
  readonly isForeignSheet: boolean;

  constructor(error: ProjectError) {
    super(error);
    this.isSchemaWritten = error.isSchemaWritten === true;
    this.hasSchemaMoved = error.hasSchemaMoved === true;
    this.isSchemaLost = error.isSchemaLost === true;
    this.isForeignProject = error.code === PROJECT_ERROR.projectMismatch;
    this.isSheetKept = error.isSheetKept === true;
    this.isForeignSheet = error.foreignAt === DOC_PART.schema;
  }
}
