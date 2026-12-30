// @vitest-environment node
// What holds after every step: the queue of the windows is the one of the model.
import { now } from './run';
import type { Run } from './run';

export async function wrong(run: Run): Promise<string | null> {
  const { returned } = now(run);
  const { changed, shown, shownByModel, waiting } = run;

  if (changed !== null) {
    return changed;
  }

  if (returned.length !== new Set(returned).size) {
    return `twice in the queue: ${returned.join()}`;
  }

  if (shown.join() !== shownByModel.join()) {
    return `windows ${shown.join() || '-'}, by the model ${shownByModel.join() || '-'}`;
  }

  if (returned.join() !== waiting.join()) {
    return `waiting ${returned.join() || '-'}, by the model ${waiting.join() || '-'}`;
  }

  return null;
}
