export type ModelErrorCode =
  | 'empty_name'
  /** No operation throws it any more (a node may be linked to itself); kept so that code which handles it still compiles. */
  | 'self_loop'
  | 'unknown_node'
  | 'duplicate_id'
  | 'not_found'
  | 'invalid_position'
  | 'invalid_id';

/** Thrown by an operation before it writes anything to the draft. */
export class ModelError extends Error {
  readonly code: ModelErrorCode;

  constructor(code: ModelErrorCode, message: string) {
    super(message);
    this.name = 'ModelError';
    this.code = code;
  }
}
