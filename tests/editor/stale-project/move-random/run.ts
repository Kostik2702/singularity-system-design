// @vitest-environment node
// One run of the acting program against the window: every step is done and judged.
import { type Counts } from './counts';
import type { Step } from './draw';
import type { Setting } from './shapes';
import { createScene } from './scene';
import { createWatch } from './watch';
import { createWriteRules } from './write-rules';
import { createEndRules } from './end-rules';
import { createActions } from './actions';
import { createStepRules } from './step-rules';

export async function run(
  steps: readonly Step[],
  { autosave, isLying }: Setting,
  counts: Counts,
): Promise<string | null> {
  const scene = await createScene({ steps, autosave, isLying, counts });
  const { actions, finish, judgeAfter, judgeRemoved, prepare } = createStepRules(
    createActions(createEndRules(createWriteRules(createWatch(scene)))),
  );

  for (const [i, step] of steps.entries()) {
    const turn = await prepare(step, i);
    const stopped = await actions[step.kind](turn);

    if (turn.isOver) {
      return stopped ?? null;
    }

    if (stopped) {
      return stopped;
    }

    if (turn.isGone) {
      return judgeRemoved(turn);
    }

    const wrong = await judgeAfter(turn);

    if (turn.isOver || wrong !== null) {
      return wrong;
    }
  }

  return finish();
}
