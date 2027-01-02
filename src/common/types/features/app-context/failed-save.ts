import type { WindowOnlyPart } from '@/common/types/editor/window-only-part';

/** What a question about leaving or closing knows of the save that was refused. */
export interface FailedSave {
  windowOnlyPart?: WindowOnlyPart;
  hasRefusedContracts?: boolean;
  hasHalfSavedLink?: boolean;
}
