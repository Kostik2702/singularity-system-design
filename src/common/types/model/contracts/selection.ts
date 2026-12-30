import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { CONTRACT_ENTRY_KIND } from '@/common/constants/model/contracts/contract-entry-kind';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { CHAIN_REFUSAL } from '@/common/constants/model/contracts/chain-refusal';
import type { CONTRACT_ENTRY_REASON } from '@/common/constants/model/contracts/contract-entry-reason';

export type ContractSelection = EdgeContractSelection | ChainContractSelection;

export interface EdgeContractSelection {
  kind: typeof CONTRACT_ENTRY_KIND.edge;
  edgeId: string;
}

/** `edges[0]` comes before `edges[1]` in `schema.edges`. */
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

export type ChainCheck = FoundChain | RefusedChain;

export interface FoundChain {
  queueId: string;
}

export interface RefusedChain {
  refusal: ChainRefusal;
}

export interface SelectedElements {
  nodes: readonly string[];
  edges: readonly string[];
}
