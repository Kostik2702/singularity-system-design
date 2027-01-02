// A sheet of a schema the project does not have, and what a deletion has to say of it.
import type { KeptFile } from '@/common/types/storage/projects/project';
import {
  type Content,
  contractsOf,
  sheetOf,
} from '@tests/storage/contracts/delete-schema-owner/documents';
import { ID_A, ID_Z } from '@tests/storage/orphan-contracts/contents';
import type { Deleted } from '@tests/storage/orphan-contracts/support';

export const OUTSIDER = 'Чужая';
export const SHEET_Z = sheetOf(ID_Z, { name: OUTSIDER });
export const OWN_CONTRACTS = contractsOf(ID_A);

export function outsiderSheet(more: object): string {
  return sheetOf(ID_Z, { name: OUTSIDER, ...more });
}

export type Place = 'sheet' | 'contracts';

export interface Expected {
  ownerId?: string;
  owner?: string;
}

/** The one call about a sheet of a schema outside the project: no name to give the file back. */
export function toldOutsider(
  { world, sheetName, contractsName }: Deleted,
  place: Place,
  { ownerId = ID_Z, owner = OUTSIDER }: Expected = {},
): KeptFile[] {
  return [{ ownerId, owner, path: world.path(place === 'sheet' ? sheetName : contractsName) }];
}

/** The name of a row and its content, the contracts of A beside it. */
export type ContentRow = [name: string, content: Content];
