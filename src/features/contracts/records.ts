import type { UnreadContractRecord } from '@/common/types/features/contracts/rows';
import type { SliceEdge } from '@/common/types/features/contracts/slice';
import type { ContractRead } from '@/common/types/model/contracts/contract-read';
import { CONTRACT_READ_ERROR } from '@/common/constants/model/contracts/contract-read-error';
import { duplicateMessageIds, emptyContractsFile } from '@/model/contracts';
import { readEdgeContracts } from '@/model/contracts/forms';

const readCache = new WeakMap<readonly unknown[], readonly ContractRead[]>();

/** Records are immutable, so a read lives as long as its array. */
export function readEdge(edge: SliceEdge): readonly ContractRead[] {
  const records = edge.contracts;

  if (records === null) {
    return [];
  }

  let reads = readCache.get(records);

  if (reads === undefined) {
    reads = readEdgeContracts(
      { ...emptyContractsFile(''), edges: { [edge.id]: records } },
      edge.id,
    );
    readCache.set(records, reads);
  }

  return reads;
}

export function contractIdOf(read: ContractRead, index: number): string {
  const raw = read.isKnown ? read.contract : read.raw;
  const id = typeof raw === 'object' && raw !== null ? (raw as UnreadContractRecord).id : undefined;

  return typeof id === 'string' && id !== '' ? id : `#${index}`;
}

export function hasOwnId(read: ContractRead): boolean {
  const raw = read.isKnown ? read.contract : read.raw;
  const id = typeof raw === 'object' && raw !== null ? (raw as UnreadContractRecord).id : undefined;

  return typeof id === 'string' && id !== '';
}

export function isDuplicateIdRead(read: ContractRead): boolean {
  return !read.isKnown && read.reason === CONTRACT_READ_ERROR.duplicateId;
}

/**
 * "edge/id", or "edge#index" for a row without its own unique id, so two keys never collide.
 * See docs/code/contracts-view.md
 */
export function rowKeyOf(edgeId: string, read: ContractRead, index: number): string {
  return hasOwnId(read) && !isDuplicateIdRead(read)
    ? `${edgeId}/${contractIdOf(read, index)}`
    : `${edgeId}#${index}`;
}

/** Cached like `readCache`: records are immutable. */
const duplicateCache = new WeakMap<readonly unknown[], ReadonlySet<number>>();

export function duplicatesOf(edge: SliceEdge): ReadonlySet<number> {
  const records = edge.contracts;

  if (records === null) {
    return new Set();
  }

  let places = duplicateCache.get(records);

  if (places === undefined) {
    places = duplicateMessageIds(
      { ...emptyContractsFile(''), edges: { [edge.id]: records } },
      edge.id,
    );
    duplicateCache.set(records, places);
  }

  return places;
}
