import type { ModelIssue } from '../../model';

export type FormatErrorCode =
  | 'invalid_json'
  | 'invalid_shape'
  | 'newer_version'
  | 'missing_version'
  | 'duplicate_id'
  | 'duplicate_file'
  | 'dangling_edge'
  | 'reserved_id'
  | 'reserved_key';

export interface FormatError {
  code: FormatErrorCode;
  /** Human-readable place in the file, same notation as `ModelIssue.path`, e.g. `nodes[1].name`. */
  path?: string;
  message: string;
}

export type FormatResult<T> =
  { ok: true; data: T; warnings: ModelIssue[] } | { ok: false; errors: FormatError[] };
