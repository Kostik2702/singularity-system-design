import type { SchemaFile } from '../schema/schema';

export type ContractSelection =
  | { kind: 'edge'; edgeId: string }
  /** edges[0] стоит раньше в schema.edges (FR-78). */
  | { kind: 'chain'; queueId: string; edges: readonly [string, string] };

export type ChainRefusal =
  'notAsync' | 'noCommonEnd' | 'commonNotQueue' | 'sameParticipant' | 'otherIsQueue' | 'selfLoop';

export type ContractEntry =
  | { kind: 'none' }
  | { kind: 'hint'; reason: 'notChain' | 'tooMany' | 'mixed'; refusal?: ChainRefusal }
  | { kind: 'edge'; selection: Extract<ContractSelection, { kind: 'edge' }>; count: number }
  | { kind: 'chain'; selection: Extract<ContractSelection, { kind: 'chain' }> };

export type SchemaGraph = Pick<SchemaFile, 'nodes' | 'edges'>;
