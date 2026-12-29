import type { DocPart } from '@/common/types/editor/doc-part';
import type { HistoryState, PartPatches, PartStamps } from '@/common/types/editor/history';
import { DOC_PART } from '@/common/constants/model/doc-part';

export const PARTS: readonly DocPart[] = [DOC_PART.schema, DOC_PART.contracts];

export function nextStamp(state: HistoryState): number {
  state.stampCounter += 1;

  return state.stampCounter;
}

export function stampParts(state: HistoryState, patches: PartPatches): Partial<PartStamps> {
  const stamps: Partial<PartStamps> = {};

  for (const part of PARTS) {
    if (patches[part] !== undefined) {
      stamps[part] = nextStamp(state);
    }
  }

  return stamps;
}

/** A part the change does not touch keeps its stamp. */
export function setCurrentStamps(state: HistoryState, stamps: Partial<PartStamps>): void {
  Object.assign(state.current, stamps);
}
