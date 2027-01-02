// How a run is brought to an end and what is expected there.
import { expect } from 'vitest';
import { isSheetCopy } from '@tests/editor/stale-project/sheet-copies';
import { DIR, calm } from '@tests/editor/turn/support';
import { releaseAll } from './actions';
import { onDisk, isFree } from './expectations';
import { answer } from './sheets';
import { type Sim, say, nameOf } from './sim';

/** The disk answers again, and everything begun is brought to its end. */
export async function settleRun(sim: Sim) {
  for (let i = 0; i < 80; i += 1) {
    releaseAll(sim);
    await calm(12);

    if (sim.hasLeft) {
      break;
    }

    if (sim.world.now().leaveQuestion !== null) {
      answer(sim);
    } else if (isFree(sim)) {
      break;
    }
  }

  await calm();
}

/** No other program is here, so the window takes none of its own sheets for a changed one. */
async function expectNoSheetCopies(sim: Sim) {
  const { disk, seen } = sim.world;
  const names = (await disk.inner.list(`${DIR}/schemas`)).map(({ name }) => name);

  expect(
    {
      copies: names.filter((name) => isSheetCopy(name)),
      bars: seen.filter(({ sheetAside }) => sheetAside !== null).length,
    },
    say(sim, 'a copy of a sheet'),
  ).toEqual({ copies: [], bars: 0 });
}

function expectLatestChoiceDone(sim: Sim) {
  const last = sim.way;

  if (last === null || last.refused !== sim.refused) {
    return;
  }

  if (last.to === 'projects') {
    expect(sim.hasLeft, say(sim, 'has not left')).toBe(true);
  } else {
    expect(nameOf(sim, sim.world.open()), say(sim, 'the latest choice is not open')).toBe(
      nameOf(sim, last.to),
    );
  }
}

function expectStillSheet(sim: Sim) {
  const { world, created } = sim;

  if (sim.hasLeft) {
    return;
  }

  expect(world.now().isSwitching ?? false, say(sim, 'a schema is on its way for ever')).toBe(false);

  if (world.open() !== null) {
    expect(sim.model.has(world.open()!), say(sim, 'a deleted one is open')).toBe(true);
  }

  if (created !== null) {
    expect(typeof created).toBe('string');
  }
}

export async function expectEnd(sim: Sim) {
  const { problems, waiting, world } = sim;

  expect(problems[0], problems[0]).toBeUndefined();
  expect([waiting, sim.hasLeft || !world.now().isBusy], say(sim, 'something never ended')).toEqual([
    [],
    true,
  ]);
  await onDisk(sim, 'at the end');
  expect((await world.onDisk()).sort(), say(sim, 'the disk')).toEqual(
    [...sim.model.values()].sort(),
  );
  await expectNoSheetCopies(sim);
  expectLatestChoiceDone(sim);
  expectStillSheet(sim);
}
