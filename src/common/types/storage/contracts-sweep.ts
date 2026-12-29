import type { SCHEMA_OWNER } from '@/common/constants/storage/schema-owner';
import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';

/**
 * What a file says about its owner: `id` and `schemaId` of the top level of its JSON; `''` for one that is no string.
 * `newer`: its `formatVersion` is one this build does not support yet.
 */
export interface FileOwnerKeys {
  readonly id: string;
  readonly schemaId: string;
  readonly newer: boolean;
  /** `name`, of a file of a schema only (it has `nodes`): that of `project.json` is no name of a schema. */
  readonly name: string;
}

/**
 * Whose the schema file is, asked by a write of the schema `schemaId` before it takes or touches the file: there is
 * none (`absent`), the id inside is this one (`own`, or `newer` when the file is of a newer format), it is that of
 * another schema (`foreign`, whether the project knows it or not), or the file does not say (`unknown`).
 */
export type SchemaOwner = PlainSchemaOwner | ForeignSchemaOwner;

export interface PlainSchemaOwner {
  kind:
    | typeof SCHEMA_OWNER.absent
    | typeof SCHEMA_OWNER.own
    | typeof SCHEMA_OWNER.newer
    | typeof SCHEMA_OWNER.unknown;
}

export interface ForeignSchemaOwner {
  kind: typeof SCHEMA_OWNER.foreign;
  id: string;
}

export interface FreeSchemaFile {
  file: string;
  own: boolean;
}

/** The key of a file that names its owner: `id` of a schema file, `schemaId` of a contracts file. */
export type OwnerKey = keyof Pick<FileOwnerKeys, 'id' | 'schemaId'>;

/** What a file has to say to be that of the schema. */
export interface OwnerMark {
  key: OwnerKey;
  schemaId: string;
}

/** A free file is looked for: from which name, among which entries, for which schema. */
export interface FreeFileQuery {
  previous: string;
  schemas: readonly Pick<ProjectSchemaEntry, 'file'>[];
  schemaId: string;
}

/** The schema that was just deleted. */
export interface DeletedSchema {
  /** The `file` of its entry. */
  file: string;
  schemaId: string;
  /** Only a file that says it is of this schema goes. */
  isOwnOnly: boolean;
}

/** One of the two files under the name of a deleted schema. */
export interface FileUnderDeletedName {
  /** `null`: it was not read. */
  keys: FileOwnerKeys | null;
  /** The key that names its owner. */
  key: OwnerKey;
  /** The second file under that name. */
  other: FileOwnerKeys | null;
}
