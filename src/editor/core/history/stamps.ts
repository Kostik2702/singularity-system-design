import type { DocPart } from '../../../common/types/editor/doc-part';
import type { HistoryState, PartPatches, PartStamps } from '../../../common/types/editor/history';
import { DOC_PART } from '../../../common/constants/model/doc-part';

export const PARTS: readonly DocPart[] = [DOC_PART.schema, DOC_PART.contracts];

export function nextStamp(state: HistoryState): number {
  state.stampCounter += 1;

  return state.stampCounter;
}

/** New stamps for the states that the change puts its parts in. */
export function stampParts(state: HistoryState, patches: PartPatches): Partial<PartStamps> {
  const stamps: Partial<PartStamps> = {};

  for (const part of PARTS) {
    if (patches[part] !== undefined) {
      stamps[part] = nextStamp(state);
    }
  }

  return stamps;
}

/** `stamps` holds a stamp for each part its change touches and for no other: the rest keep theirs. */
export function setCurrentStamps(state: HistoryState, stamps: Partial<PartStamps>): void {
  Object.assign(state.current, stamps);
}
