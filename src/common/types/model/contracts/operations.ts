import type { Draft } from 'immer';
import type { RawRecord } from '../../shared/raw-record';
import type { ContractsFile } from './contracts-file';

export type ContractsDraft = Draft<ContractsFile>;

export type RawContainer = RawRecord | unknown[];

export interface ParentLink {
  container: RawContainer;
  key: string | number;
}

export interface FoundPart {
  list: unknown[];
  index: number;
  raw: RawRecord;
  link: ParentLink;
}

export type PathWalk =
  | { found: true; node: unknown; link: ParentLink }
  | { found: false; holder: RawRecord; creates: string[] };

/** Where a part operation writes: the list at the end of the path of one contract. */
export type PartListTarget = { list: unknown[] } | { holder: RawRecord; creates: string[] };
