import type { ModelErrorCode, ModelIssue } from '@/common/types/model/schema/parse-result';
import type { FormatError, FormatResult } from '@/common/types/storage/serialization/format-error';
import type {
  FileFormat,
  IsOwnNumber,
  RawReadSuccess,
} from '@/common/types/storage/serialization/parse';
import { keepExactNumbers, markExactNumbers } from '@/model';
import { readRaw } from './read-raw';

function fromModelIssue(issue: ModelIssue<ModelErrorCode>): FormatError {
  const error: FormatError = { code: issue.code, path: issue.path, message: issue.message };

  if (issue.reserved) {
    error.reserved = issue.reserved;
  }

  return error;
}

/** Gives `data` the marks of the text at the places the format has no number of its own. */
function keepNumbersOfText(
  data: object,
  { body, marked = markExactNumbers(body) }: RawReadSuccess,
  isOwnNumber: IsOwnNumber,
): void {
  if (marked !== body) {
    keepExactNumbers(data, JSON.parse(marked) as object, isOwnNumber);
  }
}

/**
 * `isOwnNumber` null (the contracts file): marked before the model. Otherwise the model checks the file as
 * `JSON.parse` reads it, and only then the places the format does not know take their marks.
 */
export function readFile<Model>(text: string, format: FileFormat<Model>): FormatResult<Model> {
  const read = readRaw(text, format);

  if (!read.ok) {
    return read;
  }

  const parsed = format.parseModel(read.raw);

  if (!parsed.ok) {
    return { ok: false, errors: parsed.errors.map(fromModelIssue) };
  }

  // Limit: a schema or project file of an older version keeps no marks. A step of SCHEMA_MIGRATIONS or
  // PROJECT_MIGRATIONS may move a value, so the places of the text are not the places of the model any more.
  if (format.isOwnNumber && read.version === format.target) {
    keepNumbersOfText(parsed.data as object, read, format.isOwnNumber);
  }

  const answer: FormatResult<Model> = { ok: true, data: parsed.data, warnings: parsed.warnings };

  if (read.hasRepeatedKey) {
    answer.hasRepeatedKey = true;
  }

  return answer;
}
