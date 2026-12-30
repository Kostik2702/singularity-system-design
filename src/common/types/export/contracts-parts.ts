import type {
  ContractErrorEntry,
  EdgeEndKey,
  WebSocketMessage,
} from '@/common/types/model/contracts/contract';
import type { ContractsMarkdownLabels } from './contracts-labels';

export type MarkdownBlocks = string[][];

export interface MarkdownPartsContext {
  readonly labels: ContractsMarkdownLabels;
  /** Names of the nodes of the edge; already escaped. */
  readonly endNames: Readonly<Record<EdgeEndKey, string>>;
}

export interface MarkdownErrorRow extends Pick<ContractErrorEntry, 'code' | 'description'> {
  status?: string;
}

/** `when` is a key of a reply only. */
export interface WebSocketMessageBlock {
  heading: string;
  message: WebSocketMessage;
  when?: string;
}
