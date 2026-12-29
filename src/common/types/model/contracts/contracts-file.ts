import type { CONTRACTS_FORMAT_VERSION } from '@/model/contracts/file';

export interface ContractsFile {
  formatVersion: typeof CONTRACTS_FORMAT_VERSION;
  /** Id of the owner schema, compared on read. */
  schemaId: string;
  /** Keyed by edge id; an edge without contracts has no key. Written in code unit order of the ids. */
  edges: Readonly<Record<string, readonly unknown[]>>;
  /** Unknown top level keys are kept. */
  [unknown: string]: unknown;
}
