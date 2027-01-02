// Cutting a failed run down to the fewest steps that still fail.
import type { Step } from './draw';
import { run } from './run';
import type { Cut } from './shapes';

function withoutFailures(best: Step[], { step, i }: Cut): Step[][] {
  return step.failures.length ? [best.with(i, { ...step, failures: [] })] : [];
}

function withoutLanding(best: Step[], { step, i }: Cut): Step[][] {
  return step.landing ? [best.with(i, { ...step, landing: undefined })] : [];
}

function withoutBetween(best: Step[], { step, i }: Cut): Step[][] {
  return step.between ? [best.with(i, { ...step, between: undefined })] : [];
}

/** The same failure with as few steps and as little done to them as can be. */
export async function shorten(steps: Step[], autosave: boolean, isLying: boolean) {
  let best = steps;
  let why = (await run(best, { autosave, isLying }, {}))!;

  for (let isChanged = true; isChanged;) {
    isChanged = false;
    const tries: Step[][] = best.flatMap((step, i) => [
      best.filter((_, index) => index !== i),
      ...step.mid.map((_, index) =>
        best.with(i, { ...step, mid: step.mid.filter((_, position) => position !== index) }),
      ),
      ...(step.hands ?? []).map((_, index) =>
        best.with(i, {
          ...step,
          hands: step.hands!.filter((_hand, position) => position !== index),
        }),
      ),
      ...withoutFailures(best, { step, i }),
      ...withoutLanding(best, { step, i }),
      ...withoutBetween(best, { step, i }),
    ]);

    for (const shorter of tries) {
      const again = await run(shorter, { autosave, isLying }, {});

      if (again === null) {
        continue;
      }

      [best, why, isChanged] = [shorter, again, true];
      break;
    }
  }

  return `${why}\nautosave ${autosave}\n${JSON.stringify(best)}`;
}
