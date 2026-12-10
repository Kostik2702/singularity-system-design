import type { ModelErrorCode, ModelIssue } from '../../model';

export type FormatErrorCode = ModelErrorCode | 'invalid_json' | 'newer_version' | 'missing_version';

export interface FormatError {
  code: FormatErrorCode;
  /** Human-readable place in the file, same notation as `ModelIssue.path`, e.g. `nodes[1].name`. */
  path?: string;
  message: string;
}

export type FormatResult<T> =
  { ok: true; data: T; warnings: ModelIssue[] } | { ok: false; errors: FormatError[] };
