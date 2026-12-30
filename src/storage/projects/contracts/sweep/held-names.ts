import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { StorageEntry } from '@/common/types/storage/adapter';
import { NAME_LIMIT_CHARS, slugify, uniqueName } from '@/storage/projects/naming';
import { SCHEMAS_DIR } from '@/storage/projects/schema/schema-path';
import { CONTRACTS_SUFFIX, SCHEMA_EXTENSION, contractsFileOf, pathKey, stemOf } from './names';

const OWN_PART_LIMIT_CHARS = 50;

/**
 * The one rule "this path is held by a live schema": it is the file or the contracts file of one of
 * `schemas` (a schema file without `.json` and `X.json` share `X.contracts.json`).
 */
export function heldBySchema(
  schemas: readonly Pick<ProjectSchemaEntry, 'file'>[],
): (path: string) => boolean {
  const held = new Set<string>();

  for (const entry of schemas) {
    held.add(pathKey(entry.file));
    held.add(pathKey(contractsFileOf(entry.file)));
  }

  return (path) => held.has(pathKey(path));
}

/**
 * `base`, `base-2`, ... while no entry of `schemas` holds the schema file or contracts file of the
 * name. `taken` are the stems not to offer. Never ends: the caller stops at its choice.
 */
export function* stemsNotHeld(
  base: string,
  schemas: readonly Pick<ProjectSchemaEntry, 'file'>[],
  taken: readonly string[] = [],
): Generator<string, never> {
  const held = heldBySchema(schemas);
  const names = new Set(schemas.map((entry) => pathKey(entry.file.split('/').pop() ?? '')));
  const offered = new Set(taken.map((stem) => `${stem}${SCHEMA_EXTENSION}`.toLowerCase()));

  for (;;) {
    const stem = uniqueName(base, SCHEMA_EXTENSION, offered);
    const file = `${stem}${SCHEMA_EXTENSION}`;

    offered.add(file.toLowerCase());
    const path = `${SCHEMAS_DIR}/${file}`;

    if (!names.has(pathKey(file)) && !held(path) && !held(contractsFileOf(path))) {
      yield stem;
    }
  }
}

/**
 * The stem of a new schema's file: free on disk and among `schemas`, its contracts file too, so
 * that the new schema never meets the contracts file of another. `onDisk` are the entries of
 * `schemas/`.
 */
export function freeSchemaStem(
  base: string,
  onDisk: readonly Pick<StorageEntry, 'name'>[],
  schemas: readonly Pick<ProjectSchemaEntry, 'file'>[],
): string {
  const taken = new Set(onDisk.map((entry) => pathKey(entry.name)));
  const stems = stemsNotHeld(base, schemas);

  for (;;) {
    const stem = stems.next().value;

    if (
      !taken.has(pathKey(`${stem}${SCHEMA_EXTENSION}`)) &&
      !taken.has(pathKey(`${stem}${CONTRACTS_SUFFIX}`))
    ) {
      return stem;
    }
  }
}

/** The part of a file name that comes from the id; one edited by hand may be longer: the number still has to fit. */
function ownPart(id: string): string {
  return slugify(id, 'schema').slice(0, OWN_PART_LIMIT_CHARS).replace(/-$/, '');
}

/**
 * Whether `file` is named by the id of its schema (`fileByOwnId`): the name alone says nothing about what lies there.
 */
export function isNamedByOwnId({ id, file }: Pick<ProjectSchemaEntry, 'id' | 'file'>): boolean {
  return new RegExp(`-${ownPart(id)}(-\\d+)?$`, 'i').test(stemOf(file));
}

/**
 * A name from the id, taken without a look at the disk, so such an entry comes back only with its
 * own file (`isNamedByOwnId`). See docs/code/storage.md
 */
export function fileByOwnId(
  { id, file }: Pick<ProjectSchemaEntry, 'id' | 'file'>,
  schemas: readonly Pick<ProjectSchemaEntry, 'file'>[],
): string {
  const own = ownPart(id);
  const base = stemOf(file).replace(/^-+/, '') || 'schema';

  for (let ordinal = 1; ; ordinal += 1) {
    const tail = `-${own}${ordinal === 1 ? '' : `-${ordinal}`}`;
    const name = `${base.slice(0, NAME_LIMIT_CHARS - tail.length)}${tail}`;
    const stem = uniqueName(name, SCHEMA_EXTENSION, new Set());

    if (stemsNotHeld(stem, schemas).next().value === stem) {
      return `${SCHEMAS_DIR}/${stem}${SCHEMA_EXTENSION}`;
    }
  }
}
