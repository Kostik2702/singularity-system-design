import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';

/** The contracts phase that holds the document. It has a file of its own for the same reason as `DocPart`. */
export interface ReadyContractsPhase {
  kind: typeof CONTRACTS_PHASE.ready;
  doc: ContractsFile;
}
