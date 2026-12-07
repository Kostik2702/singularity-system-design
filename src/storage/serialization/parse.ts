import {
  parseProjectFile as parseProjectModel,
  parseSchemaFile as parseSchemaModel,
  type ModelIssue,
  type ParseResult,
  type ProjectFile,
  type SchemaFile,
} from '../../model';
import {
  PROJECT_FORMAT_VERSION,
  PROJECT_MIGRATIONS,
  SCHEMA_FORMAT_VERSION,
  SCHEMA_MIGRATIONS,
  migrateToCurrent,
  type MigrationTable,
  type RawFile,
} from '../migrations';
import type { FormatError, FormatResult } from './types';

const fail = (error: FormatError): { ok: false; errors: FormatError[] } => ({
  ok: false,
  errors: [error],
});

// The model never reports `orphan_layout` as an error (it is a warning); the fallback only
// satisfies the type.
const fromModelIssue = (issue: ModelIssue): FormatError => ({
  code: issue.code === 'orphan_layout' ? 'invalid_shape' : issue.code,
  path: issue.path,
  message: issue.message,
});

/**
 * Text -> raw object at the current format version. Order is fixed: JSON, root shape,
 * formatVersion, migrations; the model runs only after that, because it accepts version 1 only.
 */
function readRaw(
  text: string,
  migrations: MigrationTable,
  target: number,
): { ok: true; raw: RawFile } | { ok: false; errors: FormatError[] } {
  let json: unknown;
  try {
    // Windows Notepad saves UTF-8 with a BOM; exactly one leading mark is dropped, anything else is invalid JSON.
    json = JSON.parse(text.startsWith('\uFEFF') ? text.slice(1) : text);
  } catch (error) {
    return fail({
      code: 'invalid_json',
      message: error instanceof Error ? error.message : 'Invalid JSON',
    });
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    return fail({ code: 'invalid_shape', path: '', message: 'File root must be a JSON object' });
  }
  const root = json as RawFile;

  if (!Object.hasOwn(root, 'formatVersion')) {
    return fail({
      code: 'missing_version',
      path: 'formatVersion',
      message: 'File has no "formatVersion"',
    });
  }
  const version = root.formatVersion;
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    return fail({
      code: 'invalid_shape',
      path: 'formatVersion',
      message: '"formatVersion" must be an integer',
    });
  }

  const migrated = migrateToCurrent(root, version, migrations, target);
  if (!migrated.ok) {
    return fail({
      code: migrated.code === 'newer_version' ? 'newer_version' : 'invalid_shape',
      path: 'formatVersion',
      message: migrated.message,
    });
  }
  return { ok: true, raw: migrated.data };
}

function readFile<T>(
  text: string,
  migrations: MigrationTable,
  target: number,
  model: (input: unknown) => ParseResult<T>,
): FormatResult<T> {
  const read = readRaw(text, migrations, target);
  if (!read.ok) return read;
  const parsed = model(read.raw);
  if (!parsed.ok) return { ok: false, errors: parsed.errors.map(fromModelIssue) };
  return parsed;
}

/** Text of a schema file -> model. `migrations` is a parameter so tests can supply an artificial table. */
export function parseSchemaFile(
  text: string,
  migrations: MigrationTable = SCHEMA_MIGRATIONS,
): FormatResult<SchemaFile> {
  return readFile(text, migrations, SCHEMA_FORMAT_VERSION, parseSchemaModel);
}

/** Text of project.json -> model. */
export function parseProjectFile(
  text: string,
  migrations: MigrationTable = PROJECT_MIGRATIONS,
): FormatResult<ProjectFile> {
  return readFile(text, migrations, PROJECT_FORMAT_VERSION, parseProjectModel);
}
