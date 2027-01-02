import type { SCHEMA_OWNER } from '@/common/constants/storage/schema-owner';
import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';

/**
 * What a file says about its owner: `id` and `schemaId` of the top level of its JSON; `''` for one that is no string.
 * `newer`: its `formatVersion` is one this build does not support yet.
 */
export interface FileOwnerKeys {
  readonly id: string;
  readonly schemaId: string;
  readonly isNewer: boolean;
  /** `name`, of a file of a schema only (it has `nodes`): that of `project.json` is no name of a schema. */
  readonly name: string;
}

/**
 * Whose the schema file is, asked by a write of the schema `schemaId` before it takes or touches the file: there is
 * none (`absent`), the id inside is this one (`own`, or `newer` when the file is of a newer format), it is that of
 * another schema (`foreign`, whether the project knows it or not), or the file does not say (`unknown`).
 */
export type SchemaOwner = PlainSchemaOwner | UnknownSchemaOwner | ForeignSchemaOwner;

export interface PlainSchemaOwner {
  kind: typeof SCHEMA_OWNER.absent | typeof SCHEMA_OWNER.own | typeof SCHEMA_OWNER.newer;
}

export interface UnknownSchemaOwner {
  kind: typeof SCHEMA_OWNER.unknown;
  /** The file is one of contracts: its `schemaId`. A write over it in place of the schema file is refused. */
  contractsOf?: string;
}

export interface ForeignSchemaOwner {
  kind: typeof SCHEMA_OWNER.foreign;
  id: string;
}

export interface FreeSchemaFile {
  file: string;
  isOwn: boolean;
  /** The bytes of the schema's own file that lies at `file`; `null`: there is no file. */
  lying: Uint8Array | null;
}

/** A place of a schema file as one read saw it; `bytes` is `null` without a file. */
export interface CandidateFile {
  owner: SchemaOwner;
  bytes: Uint8Array | null;
}

/** `madeAt`: the ISO instant for the name; `reuse`: the copy of an earlier failed write. */
export interface CopyOptions {
  madeAt: string;
  reuse: string | null;
}

/** The key of a file that names its owner: `id` of a schema file, `schemaId` of a contracts file. */
export type OwnerKey = keyof Pick<FileOwnerKeys, 'id' | 'schemaId'>;

export interface OwnerMark {
  key: OwnerKey;
  schemaId: string;
}

export interface FreeFileQuery {
  previous: string;
  schemas: readonly Pick<ProjectSchemaEntry, 'file'>[];
  schemaId: string;
}

export interface DeletedSchema {
  /** The `file` of its entry. */
  file: string;
  schemaId: string;
  /** Only a file that says it is of this schema goes. */
  isOwnOnly: boolean;
}

/** One of the two files under the name of a deleted schema, as it was read. */
export interface ReadUnderDeletedName {
  path: string;
  /** `null`: it was not read. */
  keys: FileOwnerKeys | null;
}

/** A sheet of another schema, left under one of those names. */
export interface KeptSheet {
  path: string;
  id: string;
  /** `name` of the file without blanks at the ends, `''` without one. */
  name: string;
  /** It lies under the name of the sheet, not of the contracts. */
  isUnderSheetName: boolean;
}

/** One of the two files under the name of a deleted schema, asked whether it stays. */
export interface FileUnderDeletedName {
  /** `null`: it was not read. */
  keys: FileOwnerKeys | null;
  key: OwnerKey;
  /** The second file under that name. */
  other: FileOwnerKeys | null;
}
