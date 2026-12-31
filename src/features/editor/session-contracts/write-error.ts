import type { ContractsWriteFailure } from '@/common/types/storage/projects/contracts/contracts';
import type { ProjectError } from '@/common/types/storage/projects/project';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { DOC_PART } from '@/common/constants/model/doc-part';
import { ProjectOpError } from '@/features/editor/screen/errors';

/** The writer of the persistence reads the flags by name. */
export class ContractsWriteError extends ProjectOpError {
  readonly hasWrittenContracts: boolean;
  readonly isSchemaLost: boolean;
  readonly isForeignProject: boolean;
  readonly isForeignSheet: boolean;
  readonly hasForeignContracts: boolean;

  constructor(error: ProjectError, failure: ContractsWriteFailure | undefined) {
    super(error);
    this.hasWrittenContracts = failure?.isWritten === true;
    this.isSchemaLost = error.isSchemaLost === true;
    this.isForeignProject = error.code === PROJECT_ERROR.projectMismatch;
    this.isForeignSheet = error.foreignAt === DOC_PART.schema;
    this.hasForeignContracts = error.foreignAt === DOC_PART.contracts;
  }
}
