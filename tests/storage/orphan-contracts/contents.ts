// Files that lie where the sheet or the contracts of a deleted schema should, by what they say of their owner.
import {
  type Content,
  NOT_JSON,
  contractsOf,
} from '@tests/storage/contracts/delete-schema-owner/documents';

export const ID_A = 'sch_a';
/** The id of a schema the project does not have: it may be on another branch of git. */
export const ID_Z = 'sch_gone';
/** One more such schema. */
export const ID_THIRD = 'sch_third';
export const UNREADABLE = 'x_\uFFFD';

export const ORPHAN_CONTRACTS = contractsOf(ID_Z);

/** Files that do not say whose they are. */
export const OWNERLESS: [string, Content][] = [
  ['marks of a git conflict', NOT_JSON],
  ['an empty file', ''],
  ['JSON with neither key', '{"edges":{}}'],
  ['numbers for both keys', '{"id":7,"schemaId":7,"edges":{}}'],
  ['U+FFFD in both keys', JSON.stringify({ id: UNREADABLE, schemaId: UNREADABLE })],
];

/** JSON of the top-level keys alone. */
export function keys(id: unknown, schemaId: unknown): string {
  return JSON.stringify({ formatVersion: 1, id, schemaId });
}
