import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { StorageEntry } from '@/common/types/storage/adapter';
import { NAME_LIMIT_CHARS, slugify, uniqueName } from '@/storage/projects/naming';
import { SCHEMAS_DIR } from '@/storage/projects/schema-path';
import { CONTRACTS_SUFFIX, SCHEMA_EXTENSION, contractsFileOf, pathKey, stemOf } from './names';

const OWN_PART_LIMIT_CHARS = 50;

/**
 * The one rule "this path is held by a live schema" (3.2.2): the path is the file of one of `schemas` or the
 * contracts file of one of them (a schema file without `.json` and a file `X.json` share `X.contracts.json`).
 * Used by the deletion of a schema, the naming of a file and the write of `project.json`.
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
 * `base`, `base-2`, ... as long as no entry of `schemas` holds the name: not the schema file `schemas/<stem>.json`,
 * not its contracts file (3.2.2). `taken` are the stems not to offer. Never ends: the caller stops at its choice.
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
 * The stem of a new schema's file `schemas/<stem>.json`: free among the files on disk and the files of `schemas`,
 * and its contracts file `schemas/<stem>.contracts.json` is neither on disk nor held by a live schema (3.2.2), so the
 * new schema never meets the contracts file of another. `onDisk` are the entries of `schemas/`.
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

/** Whether `file` is named by the id of its schema (`fileByOwnId`): the name alone says nothing about what lies there. */
export function namedByOwnId({ id, file }: Pick<ProjectSchemaEntry, 'id' | 'file'>): boolean {
  return new RegExp(`-${ownPart(id)}(-\\d+)?$`, 'i').test(stemOf(file));
}

/**
 * A file for a schema that exists already, named without a look at the disk: the stem of `file` with the id of the
 * schema, `-2`, `-3`, ... after it while an entry of `schemas` holds the name. No entry holds it, but what lies under it
 * on disk was not looked at, so such an entry comes back only with its own file (`namedByOwnId`). The stem of `file` is
 * what gives way to keep the whole within 60 characters; its leading hyphens go, and an empty one is `schema`.
 */
export function fileByOwnId(
  { id, file }: Pick<ProjectSchemaEntry, 'id' | 'file'>,
  schemas: readonly Pick<ProjectSchemaEntry, 'file'>[],
): string {
  const own = ownPart(id);
  const base = stemOf(file).replace(/^-+/, '') || 'schema';

  for (let n = 1; ; n += 1) {
    const tail = `-${own}${n === 1 ? '' : `-${n}`}`;
    const name = `${base.slice(0, NAME_LIMIT_CHARS - tail.length)}${tail}`;
    const stem = uniqueName(name, SCHEMA_EXTENSION, new Set());

    if (stemsNotHeld(stem, schemas).next().value === stem) {
      return `${SCHEMAS_DIR}/${stem}${SCHEMA_EXTENSION}`;
    }
  }
}
