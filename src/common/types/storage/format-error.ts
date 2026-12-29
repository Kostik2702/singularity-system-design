import type { ModelErrorCode, ModelIssue } from '../model/schema/parse-result';

export type FormatErrorCode = ModelErrorCode | 'invalid_json' | 'newer_version' | 'missing_version';

export interface FormatError {
  code: FormatErrorCode;
  /** Human-readable place in the file, same notation as `ModelIssue.path`, e.g. `nodes[1].name`. */
  path?: string;
  /** 1-based line of the first syntax error; only for `invalid_json`, computed by the app, not read from the engine message. */
  line?: number;
  message: string;
  /** Same as `ModelIssue.reserved`. */
  reserved?: ModelIssue['reserved'];
}

export type FormatResult<T> = FormatSuccess<T> | FormatFailure;

export interface FormatSuccess<T> {
  ok: true;
  data: T;
  warnings: ModelIssue[];
}

export interface FormatFailure {
  ok: false;
  errors: FormatError[];
}
