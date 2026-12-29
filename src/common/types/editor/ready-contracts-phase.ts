import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';

/** A file of its own, so that saving does not depend on the types of the editor core. */
export interface ReadyContractsPhase {
  kind: typeof CONTRACTS_PHASE.ready;
  doc: ContractsFile;
}
