// One run of the acting program against the window: every step is done and judged.
import { ACTIONS } from './actions';
import type { Counts } from './counts';
import type { Step } from './draw';
import { createScene } from './scene';
import type { Setting } from './shapes';
import { finish, judgeAfter, judgeRemoved, prepare } from './step-rules';

export async function run(
  steps: readonly Step[],
  { autosave, isLying }: Setting,
  counts: Counts,
): Promise<string | null> {
  const context = await createScene({ steps, autosave, isLying, counts });

  for (const [i, step] of steps.entries()) {
    const turn = await prepare(context, step, i);
    const stopped = await ACTIONS[step.kind](context, turn);

    if (turn.isOver) {
      return stopped ?? null;
    }

    if (stopped) {
      return stopped;
    }

    if (turn.isGone) {
      return judgeRemoved(context, turn);
    }

    const wrong = await judgeAfter(context, turn);

    if (turn.isOver || wrong !== null) {
      return wrong;
    }
  }

  return finish(context);
}
