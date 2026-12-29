import type { SessionContext } from '../../../common/types/features/editor/session-context';
import { pointerReleased } from './pointer';

/** Holds the opening of the first schema back (`ProjectSessionCommands.holdFirst`); returns the release. */
export function holdFirst(context: SessionContext): () => void {
  const { firstHold } = context;

  if (firstHold.holds === 0) {
    firstHold.unheld = new Promise((resolve) => {
      firstHold.lift = () => resolve(pointerReleased());
    });
  }

  firstHold.holds += 1;
  let held = true;

  return () => {
    if (!held) {
      return;
    }

    held = false;
    firstHold.holds -= 1;

    if (firstHold.holds === 0) {
      firstHold.lift();
    }
  };
}
