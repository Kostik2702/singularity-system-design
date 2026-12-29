import type { ContractsFile } from '../../../common/types/model/contracts/contracts-file';
import type { ProjectFile } from '../../../common/types/model/schema/project-file';
import type { SchemaFile } from '../../../common/types/model/schema/schema';
import type { FormatFailure, FormatResult } from '../../../common/types/storage/format-error';
import type { MigrationTable } from '../../../common/types/storage/migrations';
import { MODEL_ERROR } from '../../../common/constants/model/model-error';
import {
  EXACT_NUMBER_KEY,
  parseContractsFile as parseContractsModel,
  parseProjectFile as parseProjectModel,
  parseSchemaFile as parseSchemaModel,
} from '../../../model';
import {
  CONTRACTS_FORMAT_VERSION,
  CONTRACTS_MIGRATIONS,
  PROJECT_FORMAT_VERSION,
  PROJECT_MIGRATIONS,
  SCHEMA_FORMAT_VERSION,
  SCHEMA_MIGRATIONS,
} from '../../migrations';
import { readFile } from './read-file';
import { failure } from './read-raw';

/** A path of `formatVersion`, `contractCount` of an edge: section, id, key. */
const EDGE_COUNT_DEPTH = 3;
/** A path of `x` or `y` of a node position: `layout`, `nodes`, id, key. */
const NODE_COORDINATE_DEPTH = 4;
/** A path of `x` or `y` of a bend: `layout`, `edges`, id, `waypoints`, index, key. */
const BEND_COORDINATE_DEPTH = 6;

function isProjectNumber(path: readonly string[]): boolean {
  return path.length === 1 && path[0] === 'formatVersion';
}

function isLayoutNumber(path: readonly string[]): boolean {
  const [, group, , field] = path;
  const last = path[path.length - 1];

  if (last !== 'x' && last !== 'y') {
    return false;
  }

  if (group === 'nodes') {
    return path.length === NODE_COORDINATE_DEPTH;
  }

  return group === 'edges' && field === 'waypoints' && path.length === BEND_COORDINATE_DEPTH;
}

/** `formatVersion`, `contractCount` of an edge, `x` and `y` of a node position and of a bend. */
function isSchemaNumber(path: readonly string[]): boolean {
  const [section] = path;

  if (section === 'edges') {
    return path.length === EDGE_COUNT_DEPTH && path[path.length - 1] === 'contractCount';
  }

  if (section === 'layout') {
    return isLayoutNumber(path);
  }

  return isProjectNumber(path);
}

// an id is written as a key of `layout` and of the contracts file: under this one the app could not open its own file
function reservedIdFailure(schema: SchemaFile): FormatFailure | undefined {
  for (const list of ['nodes', 'edges'] as const) {
    const at = schema[list].findIndex((item) => item.id === EXACT_NUMBER_KEY);

    if (at >= 0) {
      return failure({
        code: MODEL_ERROR.reservedKey,
        path: `${list}[${at}].id`,
        message: 'Reserved key',
      });
    }
  }

  return undefined;
}

/** Text of a schema file -> model. `migrations` is a parameter so tests can supply an artificial table. */
export function parseSchemaFile(
  text: string,
  migrations: MigrationTable = SCHEMA_MIGRATIONS,
): FormatResult<SchemaFile> {
  const read = readFile(text, {
    migrations,
    target: SCHEMA_FORMAT_VERSION,
    parseModel: parseSchemaModel,
    isOwnNumber: isSchemaNumber,
  });

  if (!read.ok) {
    return read;
  }

  return reservedIdFailure(read.data) ?? read;
}

/** Text of project.json -> model. `hasSharedFiles`: see the model parser. */
export function parseProjectFile(
  text: string,
  migrations: MigrationTable = PROJECT_MIGRATIONS,
  hasSharedFiles?: boolean,
): FormatResult<ProjectFile> {
  return readFile(text, {
    migrations,
    target: PROJECT_FORMAT_VERSION,
    parseModel: (input) => parseProjectModel(input, hasSharedFiles),
    isOwnNumber: isProjectNumber,
  });
}

/**
 * Text of a contracts file -> model: the envelope only (JSON, shape, version, migrations, `__proto__`); a contract
 * is checked later, when it is shown, so one broken contract never blocks the file.
 */
export function parseContractsFile(
  text: string,
  migrations: MigrationTable = CONTRACTS_MIGRATIONS,
): FormatResult<ContractsFile> {
  return readFile(text, {
    migrations,
    target: CONTRACTS_FORMAT_VERSION,
    parseModel: parseContractsModel,
    isOwnNumber: null,
  });
}
