import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { ContractsMarkdownRenderer } from './contracts-render';

/**
 * Ready-made strings in the interface language. The module adds no natural-language words of its own:
 * everything that is neither schema data nor markup comes from here.
 */
export interface MarkdownLabels {
  readonly nodes: string;
  readonly edges: string;
  readonly notes: string;
  /** Heading of the schemas list in the project index. */
  readonly schemas: string;
  /** Property captions by registry field key (`tech` -> "Technology"). A missing key falls back to the key itself. */
  readonly fields: Readonly<Record<string, string>>;
}

/** The renderer of the contracts section is loaded lazily by the caller. */
export interface ContractsExport {
  readonly doc: ContractsFile;
  readonly renderer: ContractsMarkdownRenderer;
}
