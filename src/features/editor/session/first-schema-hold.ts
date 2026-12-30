import type { SessionContext } from '@/common/types/features/editor/session/session-context';
import { pointerReleased } from './pointer';

export function holdFirst(context: SessionContext): () => void {
  const { firstHold } = context;

  if (firstHold.holds === 0) {
    firstHold.unheld = new Promise((resolve) => {
      firstHold.lift = () => resolve(pointerReleased());
    });
  }

  firstHold.holds += 1;
  let isHeld = true;

  return () => {
    if (!isHeld) {
      return;
    }

    isHeld = false;
    firstHold.holds -= 1;

    if (firstHold.holds === 0) {
      firstHold.lift();
    }
  };
}
