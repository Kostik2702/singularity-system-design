import type {
  ContractErrorEntry,
  EdgeEndKey,
  WsMessage,
} from '@/common/types/model/contracts/contract';
import type { ContractsMarkdownLabels } from './contracts-labels';

export type MarkdownBlocks = string[][];

export interface MarkdownPartsContext {
  readonly labels: ContractsMarkdownLabels;
  /** Names of the nodes of the edge; already escaped. */
  readonly endNames: Readonly<Record<EdgeEndKey, string>>;
}

/** An error of a contract of any form, as the table of errors reads it. */
export interface MarkdownErrorRow extends Pick<ContractErrorEntry, 'code' | 'description'> {
  status?: string;
}

/** One message of a WebSocket contract as it is written; `when` is a key of a reply only. */
export interface WsMessageBlock {
  heading: string;
  message: WsMessage;
  when?: string;
}
