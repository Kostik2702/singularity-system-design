import type { DocPart } from '@/common/types/editor/doc-part';

/** What a question about leaving or closing knows of the save that was refused. */
export interface FailedSave {
  windowOnlyPart?: DocPart;
  hasRefusedContracts?: boolean;
  hasHalfSavedLink?: boolean;
}
