export type ModelOpErrorCode =
  | 'empty_name'
  | 'unknown_node'
  | 'duplicate_id'
  | 'not_found'
  | 'invalid_position'
  | 'invalid_id'
  | 'note_edge'
  | 'duplicate_edge'
  | 'contract_not_found'
  | 'part_not_found'
  | 'invalid_path'
  | 'contracts_unavailable'
  | 'loop_edge'
  | 'unknown_form';

/** Thrown by an operation before it writes anything to the draft. */
export class ModelError extends Error {
  readonly code: ModelOpErrorCode;

  constructor(code: ModelOpErrorCode, message: string) {
    super(message);
    this.name = 'ModelError';
    this.code = code;
  }
}
