import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { ContractsMarkdownRenderer } from './contracts-render';

/**
 * Ready-made strings in the interface language. The module adds no natural-language words of its own:
 * everything that is neither schema data nor markup comes from here.
 */
export interface MarkdownLabels {
  /** Heading of the nodes section. */
  readonly nodes: string;
  /** Heading of the edges section. */
  readonly edges: string;
  /** Heading of the notes section. */
  readonly notes: string;
  /** Heading of the schemas list in the project index. */
  readonly schemas: string;
  /** Property captions by registry field key (`tech` -> "Technology"). A missing key falls back to the key itself. */
  readonly fields: Readonly<Record<string, string>>;
}

/** Contracts of the schema and the renderer that turns them into the section «Контракты» (loaded lazily by the caller). */
export interface ContractsExport {
  readonly doc: ContractsFile;
  readonly renderer: ContractsMarkdownRenderer;
}
