import type { ContractsWriteFailure } from '@/common/types/storage/projects/contracts/contracts';
import type { ProjectError } from '@/common/types/storage/projects/project';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { ProjectOpError } from '@/features/editor/screen/errors';

/** The writer of the persistence reads the flags by name. */
export class ContractsWriteError extends ProjectOpError {
  readonly hasWrittenContracts: boolean;
  readonly isSchemaLost: boolean;
  readonly isForeignProject: boolean;

  constructor(error: ProjectError, failure: ContractsWriteFailure | undefined) {
    super(error);
    this.hasWrittenContracts = failure?.isWritten === true;
    this.isSchemaLost = error.isSchemaLost === true;
    this.isForeignProject = error.code === PROJECT_ERROR.projectMismatch;
  }
}
