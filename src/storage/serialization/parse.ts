import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type {
  ModelErrorCode,
  ModelIssue,
  ParseResult,
} from '../../common/types/model/schema/parse-result';
import type { ProjectFile } from '../../common/types/model/schema/project-file';
import type { SchemaFile } from '../../common/types/model/schema/schema';
import type {
  FormatError,
  FormatResult,
  FormatFailure,
} from '../../common/types/storage/format-error';
import type { MigrationTable, RawFile } from '../../common/types/storage/migrations';
import type { IsOwnNumber, RawReadResult } from '../../common/types/storage/parse';
import { FORMAT_ERROR } from '../../common/constants/storage/format-error';
import { MODEL_ERROR } from '../../common/constants/model/model-error';
import { MIGRATION_ERROR } from '../../common/constants/storage/migration-error';
import {
  CONTRACTS_FILE_KEYS,
  EXACT_NUMBER_KEY,
  keepExactNumbers,
  markExactNumbers,
  ownMarkPath,
  parseContractsFile as parseContractsModel,
  parseProjectFile as parseProjectModel,
  parseSchemaFile as parseSchemaModel,
} from '../../model';
import {
  CONTRACTS_FORMAT_VERSION,
  CONTRACTS_MIGRATIONS,
  PROJECT_FORMAT_VERSION,
  PROJECT_MIGRATIONS,
  SCHEMA_FORMAT_VERSION,
  SCHEMA_MIGRATIONS,
  migrateToCurrent,
} from '../migrations';

const fail = (error: FormatError): FormatFailure => ({
  ok: false,
  errors: [error],
});

const fromModelIssue = (issue: ModelIssue<ModelErrorCode>): FormatError => ({
  code: issue.code,
  path: issue.path,
  message: issue.message,
  ...(issue.reserved && { reserved: issue.reserved }),
});

class JsonErrorAt {
  constructor(readonly offset: number) {}
}

/**
 * Offset of the first character that breaks JSON syntax (the text length when the text ends too early), or null when
 * the text is valid. Engines word and locate JSON errors differently (V8 gives a position, WebKit often none), so the
 * line shown to the user is computed here, not read out of `Error.message`.
 */
function jsonErrorOffset(text: string): number | null {
  let i = 0;
  const fail = (at: number): never => {
    throw new JsonErrorAt(at);
  };

  const skip = (): void => {
    while (text[i] === ' ' || text[i] === '\t' || text[i] === '\n' || text[i] === '\r') {
      i++;
    }
  };

  const digits = (): void => {
    if (!(text[i]! >= '0' && text[i]! <= '9')) {
      fail(i);
    }

    while (text[i]! >= '0' && text[i]! <= '9') {
      i++;
    }
  };

  const string = (): void => {
    i++;

    for (;;) {
      const c = text[i];

      if (c === undefined || c < ' ') {
        fail(i);
      }

      if (c === '"') {
        i++;

        return;
      }

      if (c === '\\') {
        const e = text[i + 1];

        if (e === 'u') {
          for (let k = 2; k < 6; k++) {
            if (!/[0-9a-fA-F]/.test(text[i + k] ?? '')) {
              fail(i + k);
            }
          }

          i += 6;
        } else if (e !== undefined && '"\\/bfnrt'.includes(e)) {
          i += 2;
        } else {
          fail(i + 1);
        }
      } else {
        i++;
      }
    }
  };

  const number = (): void => {
    if (text[i] === '-') {
      i++;
    }

    if (text[i] === '0') {
      i++;
    } else {
      digits();
    }

    if (text[i] === '.') {
      i++;
      digits();
    }

    if (text[i] === 'e' || text[i] === 'E') {
      i++;

      if (text[i] === '+' || text[i] === '-') {
        i++;
      }

      digits();
    }
  };

  const literal = (word: string): void => {
    for (const ch of word) {
      if (text[i] !== ch) {
        fail(i);
      }

      i++;
    }
  };

  const value = (): void => {
    skip();
    const c = text[i];

    if (c === '{') {
      i++;
      skip();

      if (text[i] === '}') {
        return void i++;
      }

      for (;;) {
        skip();

        if (text[i] !== '"') {
          fail(i);
        }

        string();
        skip();

        if (text[i] !== ':') {
          fail(i);
        }

        i++;
        value();
        skip();

        if (text[i] === ',') {
          i++;
        } else if (text[i] === '}') {
          return void i++;
        } else {
          fail(i);
        }
      }
    } else if (c === '[') {
      i++;
      skip();

      if (text[i] === ']') {
        return void i++;
      }

      for (;;) {
        value();
        skip();

        if (text[i] === ',') {
          i++;
        } else if (text[i] === ']') {
          return void i++;
        } else {
          fail(i);
        }
      }
    } else if (c === '"') {
      string();
    } else if (c === '-' || (c !== undefined && c >= '0' && c <= '9')) {
      number();
    } else if (c === 't') {
      literal('true');
    } else if (c === 'f') {
      literal('false');
    } else if (c === 'n') {
      literal('null');
    } else {
      fail(i);
    }
  };

  try {
    value();
    skip();

    if (i < text.length) {
      fail(i);
    }

    return null;
  } catch (error) {
    if (error instanceof JsonErrorAt) {
      return error.offset;
    }

    return null;
  }
}

/** 1-based line of `offset`; lines are split by `\n`, so CRLF is one break. */
const lineAt = (text: string, offset: number): number => {
  let line = 1;

  for (let k = 0; k < offset && k < text.length; k++) {
    if (text[k] === '\n') {
      line++;
    }
  }

  return line;
};

/**
 * Text -> raw object at the current format version. Order is fixed: JSON, root shape,
 * formatVersion, migrations; the model runs only after that, because it accepts version 1 only.
 * `exact` (the contracts file) keeps the numbers a JS number cannot hold: the checks here are still made on the file
 * as `JSON.parse` reads it, so their outcomes do not change, and what goes on to the model has the marks.
 * `body` is the text without its BOM, `version` the one the file has before the migrations.
 */
function readRaw(
  text: string,
  migrations: MigrationTable,
  target: number,
  exact: boolean,
): RawReadResult {
  let json: unknown;
  const body = text.startsWith('\uFEFF') ? text.slice(1) : text;

  try {
    // Windows Notepad saves UTF-8 with a BOM; exactly one leading mark is dropped, anything else is invalid JSON.
    json = JSON.parse(body);
  } catch (error) {
    const offset = jsonErrorOffset(body);

    return fail({
      code: FORMAT_ERROR.invalidJson,
      ...(offset === null ? {} : { line: lineAt(body, offset) }),
      message: error instanceof Error ? error.message : 'Invalid JSON',
    });
  }

  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    return fail({
      code: MODEL_ERROR.invalidShape,
      path: '',
      message: 'File root must be a JSON object',
    });
  }

  const root = json as RawFile;

  if (!Object.hasOwn(root, 'formatVersion')) {
    return fail({
      code: FORMAT_ERROR.missingVersion,
      path: 'formatVersion',
      message: 'File has no "formatVersion"',
    });
  }

  const version = root.formatVersion;

  if (typeof version !== 'number' || !Number.isInteger(version)) {
    return fail({
      code: MODEL_ERROR.invalidShape,
      path: 'formatVersion',
      message: '"formatVersion" must be an integer',
    });
  }

  let tree = root;
  const marked = exact ? markExactNumbers(body) : body;

  if (marked !== body) {
    tree = JSON.parse(marked) as RawFile;

    // a number under a key of the envelope stays a number: `formatVersion` must be one, the others are refused as before
    for (const key of CONTRACTS_FILE_KEYS) {
      if (typeof root[key] === 'number') {
        tree[key] = root[key];
      }
    }
  }

  const migrated = migrateToCurrent(tree, version, migrations, target);

  if (!migrated.ok) {
    return fail({
      code:
        migrated.code === MIGRATION_ERROR.newerVersion
          ? FORMAT_ERROR.newerVersion
          : MODEL_ERROR.invalidShape,
      path: 'formatVersion',
      message: migrated.message,
    });
  }

  // after the version: a file of a newer one is told as such, whatever keys it has
  const own = body.includes('\\u0000') ? ownMarkPath(root) : null;

  if (own !== null) {
    return fail({ code: MODEL_ERROR.reservedKey, path: own, message: 'Reserved key' });
  }

  return { ok: true, raw: migrated.data, body, version };
}

const isProjectNumber: IsOwnNumber = (path) => path.length === 1 && path[0] === 'formatVersion';

/** `formatVersion`, `contractCount` of an edge, `x` and `y` of a node position and of a bend. */
const isSchemaNumber: IsOwnNumber = (path) => {
  const [section, group, , field] = path;
  const last = path[path.length - 1];

  if (section === 'edges') {
    return path.length === 3 && last === 'contractCount';
  }

  if (section !== 'layout') {
    return isProjectNumber(path);
  }

  if (last !== 'x' && last !== 'y') {
    return false;
  }

  if (group === 'nodes') {
    return path.length === 4;
  }

  return group === 'edges' && field === 'waypoints' && path.length === 6;
};

function readFile<T>(
  text: string,
  migrations: MigrationTable,
  target: number,
  model: (input: unknown) => ParseResult<T>,
  // null (the contracts file): marked before the model. Otherwise the model checks the file as `JSON.parse` reads it,
  // and only then the places the format does not know take their marks.
  isOwnNumber: IsOwnNumber | null,
): FormatResult<T> {
  const read = readRaw(text, migrations, target, isOwnNumber === null);

  if (!read.ok) {
    return read;
  }

  const parsed = model(read.raw);

  if (!parsed.ok) {
    return { ok: false, errors: parsed.errors.map(fromModelIssue) };
  }

  // Limit: a schema or project file of an older version keeps no marks. A step of SCHEMA_MIGRATIONS or
  // PROJECT_MIGRATIONS may move a value, so the places of the text are not the places of the model any more.
  if (isOwnNumber && read.version === target) {
    const marked = markExactNumbers(read.body);

    if (marked !== read.body) {
      keepExactNumbers(parsed.data as object, JSON.parse(marked) as object, isOwnNumber);
    }
  }

  return parsed;
}

/** Text of a schema file -> model. `migrations` is a parameter so tests can supply an artificial table. */
export function parseSchemaFile(
  text: string,
  migrations: MigrationTable = SCHEMA_MIGRATIONS,
): FormatResult<SchemaFile> {
  const read = readFile(text, migrations, SCHEMA_FORMAT_VERSION, parseSchemaModel, isSchemaNumber);

  if (!read.ok) {
    return read;
  }

  // an id is written as a key of `layout` and of the contracts file: under this one the app could not open its own file
  for (const list of ['nodes', 'edges'] as const) {
    const at = read.data[list].findIndex((item) => item.id === EXACT_NUMBER_KEY);

    if (at >= 0) {
      return fail({
        code: MODEL_ERROR.reservedKey,
        path: `${list}[${at}].id`,
        message: 'Reserved key',
      });
    }
  }

  return read;
}

/** Text of project.json -> model. `sharedFiles`: see the model parser. */
export function parseProjectFile(
  text: string,
  migrations: MigrationTable = PROJECT_MIGRATIONS,
  sharedFiles?: boolean,
): FormatResult<ProjectFile> {
  return readFile(
    text,
    migrations,
    PROJECT_FORMAT_VERSION,
    (input) => parseProjectModel(input, sharedFiles),
    isProjectNumber,
  );
}

/**
 * Text of a contracts file -> model: the envelope only (JSON, shape, version, migrations, `__proto__`); a contract
 * is checked later, when it is shown, so one broken contract never blocks the file.
 */
export function parseContractsFile(
  text: string,
  migrations: MigrationTable = CONTRACTS_MIGRATIONS,
): FormatResult<ContractsFile> {
  return readFile(text, migrations, CONTRACTS_FORMAT_VERSION, parseContractsModel, null);
}
