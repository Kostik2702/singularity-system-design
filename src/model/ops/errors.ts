import type { ModelOpErrorCode } from '../../common/types/model/operation-error';

/** Thrown by an operation before it writes anything to the draft. */
export class ModelError extends Error {
  readonly code: ModelOpErrorCode;

  constructor(code: ModelOpErrorCode, message: string) {
    super(message);
    this.name = 'ModelError';
    this.code = code;
  }
}
