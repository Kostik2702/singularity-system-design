import type { ContractsWriteFailure } from '../../../common/types/storage/contracts';
import type { ProjectError } from '../../../common/types/storage/project';
import { PROJECT_ERROR } from '../../../common/constants/storage/project-error';
import { ProjectOpError } from '../screen/errors';

/** A refused write of the contracts; the writer of the persistence reads the flags by name. */
export class ContractsWriteError extends ProjectOpError {
  readonly contractsWritten: boolean;
  readonly schemaLost: boolean;
  readonly foreignProject: boolean;

  constructor(error: ProjectError, failure: ContractsWriteFailure | undefined) {
    super(error);
    this.contractsWritten = failure?.written === true;
    this.schemaLost = error.schemaLost === true;
    this.foreignProject = error.code === PROJECT_ERROR.projectMismatch;
  }
}
