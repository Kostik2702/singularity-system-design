import type { ModelErrorCode, ModelIssue } from '@/common/types/model/schema/parse-result';
import type { FORMAT_ERROR } from '@/common/constants/storage/format-error';

export type FormatErrorCode =
  | ModelErrorCode
  | typeof FORMAT_ERROR.invalidJson
  | typeof FORMAT_ERROR.newerVersion
  | typeof FORMAT_ERROR.missingVersion;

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
