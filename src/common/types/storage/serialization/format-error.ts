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
  /**
   * 1-based line of the first syntax error; only for `invalid_json`, computed by the app, not read from the engine
   * message.
   */
  line?: number;
  message: string;
  reserved?: ModelIssue['reserved'];
}

export type FormatResult<Value> = FormatSuccess<Value> | FormatFailure;

export interface FormatSuccess<Value> {
  ok: true;
  data: Value;
  warnings: ModelIssue[];
  /** Of a contracts or schema file: one object writes a key twice, and only the last entry was read. */
  hasRepeatedKey?: true;
}

export interface FormatFailure {
  ok: false;
  errors: FormatError[];
}
