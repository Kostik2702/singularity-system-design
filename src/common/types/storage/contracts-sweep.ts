import type { SCHEMA_OWNER } from '../../constants/storage/schema-owner';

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
