import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { CONTRACT_ENTRY_KIND } from '@/common/constants/model/contract-entry-kind';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { CHAIN_REFUSAL } from '@/common/constants/model/chain-refusal';
import type { CONTRACT_ENTRY_REASON } from '@/common/constants/model/contract-entry-reason';

export type ContractSelection = EdgeContractSelection | ChainContractSelection;

export interface EdgeContractSelection {
  kind: typeof CONTRACT_ENTRY_KIND.edge;
  edgeId: string;
}

/** edges[0] стоит раньше в schema.edges (FR-78). */
export interface ChainContractSelection {
  kind: typeof CONTRACT_ENTRY_KIND.chain;
  queueId: string;
  edges: readonly [string, string];
}

export type ChainRefusal = ValueOf<typeof CHAIN_REFUSAL>;

export type ContractEntry =
  NoContractEntry | HintContractEntry | EdgeContractEntry | ChainContractEntry;

export interface NoContractEntry {
  kind: typeof CONTRACT_ENTRY_KIND.none;
}

export interface HintContractEntry {
  kind: typeof CONTRACT_ENTRY_KIND.hint;
  reason: ValueOf<typeof CONTRACT_ENTRY_REASON>;
  refusal?: ChainRefusal;
}

export interface EdgeContractEntry {
  kind: typeof CONTRACT_ENTRY_KIND.edge;
  selection: EdgeContractSelection;
  count: number;
}

export interface ChainContractEntry {
  kind: typeof CONTRACT_ENTRY_KIND.chain;
  selection: ChainContractSelection;
}

export type SchemaGraph = Pick<SchemaFile, 'nodes' | 'edges'>;

/** What the check of two edges gives: the queue they make a chain through, or why they do not. */
export type ChainCheck = FoundChain | RefusedChain;

export interface FoundChain {
  queueId: string;
}

export interface RefusedChain {
  refusal: ChainRefusal;
}

/** The nodes and edges of a selection on the sheet. */
export interface SelectedElements {
  nodes: readonly string[];
  edges: readonly string[];
}
