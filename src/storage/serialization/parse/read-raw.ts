import type { FormatError, FormatFailure } from '@/common/types/storage/serialization/format-error';
import type { MigrateFailure, RawFile } from '@/common/types/storage/serialization/migrations';
import type {
  EnvelopeResult,
  JsonTextResult,
  RawFormat,
  RawReadResult,
  RawReadSuccess,
  RawTree,
} from '@/common/types/storage/serialization/parse';
import { FORMAT_ERROR } from '@/common/constants/storage/format-error';
import { MODEL_ERROR } from '@/common/constants/model/model-error';
import { MIGRATION_ERROR } from '@/common/constants/storage/migration-error';
import { CONTRACTS_FILE_KEYS, ownMarkPath, scanJsonText } from '@/model';
import { migrateToCurrent } from '@/storage/migrations';
import { isKeyedObject } from '@/storage/serialization/keyed-object';
import { jsonErrorOffset, lineAt } from './json-error';
import { hasMorePairsThanKeys } from './repeated-key';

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
function markedTree(body: string, marked: string, root: RawFile): RawFile {
  if (marked === body) {
    return root;
  }

  const tree = JSON.parse(marked) as RawFile;

  // A number under a key of the envelope stays a number: `formatVersion` must be one, the others are refused as before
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
 * From one pass over the text: the marks, and whether a key was written twice. The contracts file takes its marks
 * here, a schema file after the model; `project.json` is not scanned here.
 */
function scannedTree(body: string, root: RawFile, format: RawFormat): RawTree {
  const isContracts = format.isOwnNumber === null;

  if (!isContracts && !format.isRepeatCounted) {
    return { tree: root, hasRepeatedKey: false };
  }

  const { marked, pairCount } = scanJsonText(body);

  // By the answer of `JSON.parse`: a mark adds a key, and a migration may add or drop one
  const hasRepeatedKey = hasMorePairsThanKeys(pairCount, root);

  return isContracts
    ? { tree: markedTree(body, marked, root), hasRepeatedKey }
    : { tree: root, hasRepeatedKey, marked };
}

/**
 * The order is fixed: JSON, root shape, `formatVersion`, migrations; the model runs only after
 * that, as it accepts version 1 only. `version` is that before the migrations.
 * See docs/code/storage.md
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
  const { tree, hasRepeatedKey, marked } = scannedTree(body, root, format);
  const migrated = migrateToCurrent(tree, version, {
    table: format.migrations,
    target: format.target,
  });

  if (!migrated.ok) {
    return migrationFailure(migrated);
  }

  // After the version: a file of a newer one is told as such, whatever keys it has
  const reservedPath = body.includes('\\u0000') ? ownMarkPath(root) : null;

  if (reservedPath !== null) {
    return failure({ code: MODEL_ERROR.reservedKey, path: reservedPath, message: 'Reserved key' });
  }

  const read: RawReadSuccess = { ok: true, raw: migrated.data, body, version, marked };

  if (hasRepeatedKey) {
    read.hasRepeatedKey = true;
  }

  return read;
}
