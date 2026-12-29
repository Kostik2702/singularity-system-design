import type { SchemaFile } from '../schema/schema';

export type ContractSelection = EdgeContractSelection | ChainContractSelection;

export interface EdgeContractSelection {
  kind: 'edge';
  edgeId: string;
}

/** edges[0] стоит раньше в schema.edges (FR-78). */
export interface ChainContractSelection {
  kind: 'chain';
  queueId: string;
  edges: readonly [string, string];
}

export type ChainRefusal =
  'notAsync' | 'noCommonEnd' | 'commonNotQueue' | 'sameParticipant' | 'otherIsQueue' | 'selfLoop';

export type ContractEntry =
  NoContractEntry | HintContractEntry | EdgeContractEntry | ChainContractEntry;

export interface NoContractEntry {
  kind: 'none';
}

export interface HintContractEntry {
  kind: 'hint';
  reason: 'notChain' | 'tooMany' | 'mixed';
  refusal?: ChainRefusal;
}

export interface EdgeContractEntry {
  kind: 'edge';
  selection: EdgeContractSelection;
  count: number;
}

export interface ChainContractEntry {
  kind: 'chain';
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
