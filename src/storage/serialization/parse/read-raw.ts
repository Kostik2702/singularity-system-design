import type { FormatError, FormatFailure } from '../../../common/types/storage/format-error';
import type { MigrateFailure, RawFile } from '../../../common/types/storage/migrations';
import type {
  EnvelopeResult,
  JsonTextResult,
  RawFormat,
  RawReadResult,
} from '../../../common/types/storage/parse';
import { FORMAT_ERROR } from '../../../common/constants/storage/format-error';
import { MODEL_ERROR } from '../../../common/constants/model/model-error';
import { MIGRATION_ERROR } from '../../../common/constants/storage/migration-error';
import { CONTRACTS_FILE_KEYS, markExactNumbers, ownMarkPath } from '../../../model';
import { migrateToCurrent } from '../../migrations';
import { isKeyedObject } from '../keyed-object';
import { jsonErrorOffset, lineAt } from './json-error';

export function failure(error: FormatError): FormatFailure {
  return { ok: false, errors: [error] };
}

function invalidJsonError(body: string, error: unknown): FormatError {
  const offset = jsonErrorOffset(body);
  const message = error instanceof Error ? error.message : 'Invalid JSON';

  if (offset === null) {
    return { code: FORMAT_ERROR.invalidJson, message };
  }

  return { code: FORMAT_ERROR.invalidJson, line: lineAt(body, offset), message };
}

function readJson(body: string): JsonTextResult {
  try {
    return { ok: true, json: JSON.parse(body) };
  } catch (error) {
    return failure(invalidJsonError(body, error));
  }
}

/** Root shape, then `formatVersion`. */
function readEnvelope(root: unknown): EnvelopeResult {
  if (!isKeyedObject(root)) {
    return failure({
      code: MODEL_ERROR.invalidShape,
      path: '',
      message: 'File root must be a JSON object',
    });
  }

  if (!Object.hasOwn(root, 'formatVersion')) {
    return failure({
      code: FORMAT_ERROR.missingVersion,
      path: 'formatVersion',
      message: 'File has no "formatVersion"',
    });
  }

  const version = root.formatVersion;

  if (typeof version !== 'number' || !Number.isInteger(version)) {
    return failure({
      code: MODEL_ERROR.invalidShape,
      path: 'formatVersion',
      message: '"formatVersion" must be an integer',
    });
  }

  return { ok: true, root, version };
}

/** The file with the marks of the numbers a JS number cannot hold; `root` itself when it has none. */
function markedTree(body: string, root: RawFile): RawFile {
  const marked = markExactNumbers(body);

  if (marked === body) {
    return root;
  }

  const tree = JSON.parse(marked) as RawFile;

  // a number under a key of the envelope stays a number: `formatVersion` must be one, the others are refused as before
  for (const key of CONTRACTS_FILE_KEYS) {
    if (typeof root[key] === 'number') {
      tree[key] = root[key];
    }
  }

  return tree;
}

function migrationFailure(migrated: MigrateFailure): FormatFailure {
  return failure({
    code:
      migrated.code === MIGRATION_ERROR.newerVersion
        ? FORMAT_ERROR.newerVersion
        : MODEL_ERROR.invalidShape,
    path: 'formatVersion',
    message: migrated.message,
  });
}

/**
 * Text -> raw object at the current format version. Order is fixed: JSON, root shape,
 * formatVersion, migrations; the model runs only after that, because it accepts version 1 only.
 * The contracts file (`isOwnNumber` null) keeps the numbers a JS number cannot hold: the checks here are still made
 * on the file as `JSON.parse` reads it, so their outcomes do not change, and what goes on to the model has the marks.
 * `body` is the text without its BOM, `version` the one the file has before the migrations.
 */
export function readRaw(text: string, format: RawFormat): RawReadResult {
  // Windows Notepad saves UTF-8 with a BOM; exactly one leading mark is dropped, anything else is invalid JSON.
  const body = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const parsed = readJson(body);

  if (!parsed.ok) {
    return parsed;
  }

  const envelope = readEnvelope(parsed.json);

  if (!envelope.ok) {
    return envelope;
  }

  const { root, version } = envelope;
  const tree = format.isOwnNumber === null ? markedTree(body, root) : root;
  const migrated = migrateToCurrent(tree, version, format.migrations, format.target);

  if (!migrated.ok) {
    return migrationFailure(migrated);
  }

  // after the version: a file of a newer one is told as such, whatever keys it has
  const own = body.includes('\\u0000') ? ownMarkPath(root) : null;

  if (own !== null) {
    return failure({ code: MODEL_ERROR.reservedKey, path: own, message: 'Reserved key' });
  }

  return { ok: true, raw: migrated.data, body, version };
}
