import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020';
import type { ProjectFile } from '@/common/types/model/schema/project-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { FormatError, FormatResult } from '@/common/types/storage/format-error';
import { parseProjectFile, parseSchemaFile } from '@/storage/serialization';

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.resolve(here, '../fixtures/format');
const SCHEMA_DIR = path.resolve(here, '../../schema');

export type FileKind = 'schema' | 'project';

// Explicit inventories: a test fails when the directory and the list disagree, so a file that
// silently drops out of the directory (or is never listed) cannot shrink the checked set.
export const GOOD_SCHEMAS = [
  'chat-full.schema.json',
  'chat-overview.schema.json',
  'edge-waypoints.schema.json',
  'minimal.schema.json',
  'numeric-ids.schema.json',
  'self-loop.schema.json',
  'unicode-and-values.schema.json',
  'unknown-fields.schema.json',
  'unknown-types.schema.json',
] as const;

export const GOOD_PROJECTS = [
  'chat-app.project.json',
  'empty.project.json',
  'unknown-fields.project.json',
] as const;

/** Defects that JSON Schema can express: both the app parser and Ajv must reject. */
export const BAD_BOTH = [
  'edge-end-without-node.schema.json',
  'edge-missing-from.schema.json',
  'edge-missing-type.schema.json',
  'format-version-newer.project.json',
  'format-version-newer.schema.json',
  'format-version-string.schema.json',
  'layout-coordinate-string.schema.json',
  'layout-edge-without-waypoints.schema.json',
  'missing-format-version.schema.json',
  'missing-id.schema.json',
  'missing-layout.schema.json',
  'missing-nodes.schema.json',
  'missing-schemas.project.json',
  'name-number.project.json',
  'node-empty-id.schema.json',
  'node-missing-id.schema.json',
  'node-missing-type.schema.json',
  'node-name-number.schema.json',
  'nodes-not-array.schema.json',
  'not-object.schema.json',
  'schema-entry-without-file.project.json',
] as const;

/** Defects JSON Schema cannot express (uniqueness, references, reserved key name): only the app parser can reject. */
export const BAD_APP_ONLY = [
  'dangling-edge-from.schema.json',
  'dangling-edge-to.schema.json',
  'duplicate-edge-id.schema.json',
  'duplicate-node-id.schema.json',
  'duplicate-schema-id.project.json',
  'node-edge-id-collision.schema.json',
  // Решение лида 2026-12-06: ключ `__proto__` на любом уровне отклоняется разбором (reserved_key).
  // JSON Schema запрета на имя ключа не выражает: additionalProperties разрешает любое имя.
  'reserved-key-proto.project.json',
  'reserved-key-proto.schema.json',
  // SSD-190: id `constructor`/`prototype` зарезервированы наравне с `__proto__` (reserved_id); для JSON Schema это обычная строка.
  'reserved-id-constructor.schema.json',
  'reserved-id-prototype.schema.json',
] as const;

/** Not JSON at all: nothing to validate, the text itself is broken. */
export const BAD_NOT_JSON = [
  'empty.schema.txt',
  'trailing-comma.schema.txt',
  'truncated.project.txt',
  'truncated.schema.txt',
] as const;

export function listDir(folder: 'good' | 'bad'): string[] {
  return readdirSync(path.join(FIXTURES, folder)).sort();
}

export function readFixture(folder: 'good' | 'bad', name: string): string {
  return readFileSync(path.join(FIXTURES, folder, name), 'utf8');
}

export function kindOf(name: string): FileKind {
  if (name.includes('.schema.')) {
    return 'schema';
  }

  if (name.includes('.project.')) {
    return 'project';
  }

  throw new Error(`Fixture name "${name}" says neither .schema. nor .project.`);
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(path.join(SCHEMA_DIR, file), 'utf8'));
}

// Strict mode on: an unknown keyword or a sloppy schema must fail here, not pass unnoticed.
const ajv = new Ajv2020({ allErrors: true, strict: true });
const validators = {
  schema: ajv.compile(readJson('schema.schema.json') as object),
  project: ajv.compile(readJson('project.schema.json') as object),
};

export interface AjvVerdict {
  valid: boolean;
  /** Where the verdict was made: `json` = the text is not JSON, `schema` = JSON Schema validation. */
  stage: 'json' | 'schema';
  messages: string[];
}

export function ajvValue(kind: FileKind, value: unknown): AjvVerdict {
  const validate = validators[kind];
  const valid = validate(value);
  const messages = (validate.errors ?? []).map(
    (error) => `${error.instancePath || '/'} ${error.message ?? ''}`,
  );

  return { valid, stage: 'schema', messages };
}

export function ajvText(kind: FileKind, text: string): AjvVerdict {
  let value: unknown;

  try {
    value = JSON.parse(text);
  } catch (error) {
    return { valid: false, stage: 'json', messages: [String(error)] };
  }

  return ajvValue(kind, value);
}

export function appParse(kind: FileKind, text: string): FormatResult<SchemaFile | ProjectFile> {
  return kind === 'schema' ? parseSchemaFile(text) : parseProjectFile(text);
}

export function appErrors(kind: FileKind, text: string): FormatError[] {
  const result = appParse(kind, text);

  if (result.ok) {
    throw new Error('expected the file to be rejected, but the app accepted it');
  }

  return result.errors;
}

export function mustParseSchema(text: string): SchemaFile {
  const result = parseSchemaFile(text);

  if (!result.ok) {
    throw new Error(`schema rejected: ${JSON.stringify(result.errors)}`);
  }

  return result.data;
}

export function mustParseProject(text: string): ProjectFile {
  const result = parseProjectFile(text);

  if (!result.ok) {
    throw new Error(`project rejected: ${JSON.stringify(result.errors)}`);
  }

  return result.data;
}

/** Walks a dotted path ("nodes.0.x-color"); throws when a step is missing so a lost field is loud. */
export function at(value: unknown, dotted: string): unknown {
  let current: unknown = value;

  for (const step of dotted.split('.')) {
    if (typeof current !== 'object' || current === null || !Object.hasOwn(current, step)) {
      throw new Error(`path "${dotted}" is missing at "${step}"`);
    }

    current = (current as Record<string, unknown>)[step];
  }

  return current;
}

/** Ids of the edges whose two ends are the same node, read from the raw JSON (not through the app parser). */
export function selfLoopEdgeIds(text: string): string[] {
  const doc = JSON.parse(text) as {
    edges?: { id: string; from?: { node?: unknown }; to?: { node?: unknown } }[];
  };

  return (doc.edges ?? [])
    .filter((edge) => edge.from?.node !== undefined && edge.from.node === edge.to?.node)
    .map((edge) => edge.id);
}

/** Plain JSON object. */
export type Doc = Record<string, unknown>;

/** The object at a dotted path ("layout.nodes"); `at` throws if it is missing. */
export function subtreeOf(value: unknown, dotted: string): Doc {
  return at(value, dotted) as Doc;
}

/** Same data, every object's keys in reverse insertion order (arrays keep their order). */
export function reverseKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(reverseKeys);
  }

  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .reverse()
        .map(([key, item]) => [key, reverseKeys(item)]),
    );
  }

  return value;
}

/** Deterministic PRNG (mulberry32) so "random" orders are the same on every run. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;

  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;

    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffled<Item>(items: readonly Item[], nextRandom: () => number): Item[] {
  const out = [...items];

  for (let i = out.length - 1; i > 0; i -= 1) {
    const otherIndex = Math.floor(nextRandom() * (i + 1));

    [out[i], out[otherIndex]] = [out[otherIndex] as Item, out[i] as Item];
  }

  return out;
}

/** Same data, every object's keys in a seeded random order. */
export function shuffleKeys(value: unknown, nextRandom: () => number): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => shuffleKeys(item, nextRandom));
  }

  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      shuffled(Object.entries(value), nextRandom).map(([key, item]) => [
        key,
        shuffleKeys(item, nextRandom),
      ]),
    );
  }

  return value;
}
