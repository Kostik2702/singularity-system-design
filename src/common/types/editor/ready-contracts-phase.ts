import type { ContractsFile } from '../model/contracts/contracts-file';

/** The contracts phase that holds the document. It has a file of its own for the same reason as `DocPart`. */
export interface ReadyContractsPhase {
  kind: 'ready';
  doc: ContractsFile;
}
