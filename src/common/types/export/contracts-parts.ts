import type { ContractsMarkdownLabels } from './contracts-labels';

export type MarkdownBlocks = string[][];

export interface MarkdownPartsContext {
  readonly labels: ContractsMarkdownLabels;
  /** Names of the nodes of the edge; already escaped. */
  readonly endNames: { readonly from: string; readonly to: string };
}
