// The steps of a run: the actions of the user in the contracts view, leaving, creating and closing.
import { calm } from '@tests/editor/turn/support';
import { isFree, lookAround } from './expectations';
import type { Now } from './notices';
import { pressBegin, confirm, choose, answer } from './sheets';
import { type Sim, pick, check, nameOf, isBusyOrWaiting } from './sim';

const STEPS = 16;

type OpenSheet = NonNullable<Now['session']>;

export function releaseAll(sim: Sim) {
  while (sim.parked.length > 0) {
    sim.parked.shift()!();
  }
}

async function enterContracts(sim: Sim, open: OpenSheet) {
  const entered = Promise.resolve(open.contracts.enter()).catch(() => undefined);
  let isReady = false;

  void entered.then(() => {
    isReady = true;
  });

  for (let i = 0; i < 20 && !isReady; i += 1) {
    releaseAll(sim);
    await calm(8);
  }
}

function isStillOpen(sim: Sim, open: OpenSheet) {
  const now = sim.world.now();

  return now.session === open && !now.isBusy && open.store.getState().contracts.kind === 'ready';
}

async function addContract(sim: Sim, open: OpenSheet) {
  const id = open.schemaId;
  const { count } = sim;

  await enterContracts(sim, open);

  if (!isStillOpen(sim, open)) {
    return;
  }

  const done = open.store.getState().dispatch({
    type: 'addContract',
    edgeId: 'e_1',
    contract: { id: `C${count}`, form: 'http', method: 'GET', path: `/${count}` },
  } as never);

  if (!done.ok) {
    return;
  }

  sim.met.contractsEdited += 1;
  sim.owed.push({ of: id, name: `C${count}`, hasContract: true });
  sim.trace.push(`contract C${count} in ${nameOf(sim, id)}`);
}

/** Not `async`: whoever awaits it waits exactly as long as for the work under it. */
export function edit(sim: Sim): Promise<void> {
  const now = sim.world.now();
  const open = now.session;

  // The sheet takes nothing while something runs or is asked
  if (open === null || now.isBusy || now.leaveQuestion !== null) {
    return Promise.resolve();
  }

  sim.count += 1;
  sim.isGiven = false;
  const id = open.schemaId;
  const isBoth = (id === sim.world.x || id === sim.world.y) && sim.random() < 0.5;

  if (isBoth) {
    return addContract(sim, open);
  }

  sim.world.edit(`M${sim.count}`);
  sim.met.edited += 1;
  sim.owed.push({ of: id, name: `M${sim.count}`, hasContract: false });
  sim.trace.push(`edit M${sim.count} in ${nameOf(sim, id)}`);

  return Promise.resolve();
}

function pressLeave(sim: Sim) {
  sim.trace.push('leave');
  const isBusy = isBusyOrWaiting(sim);

  if (isBusy && sim.way !== null) {
    sim.met.chosenTwice += 1;
  }

  sim.way = { to: 'projects', refused: sim.refused, isQueued: isBusy };
  sim.running ??= 'open';
  sim.world.session.leave();
}

function noteCreated(sim: Sim, made: string) {
  const stop = sim.world.session.subscribe(() => {
    const entry = sim.world
      .now()
      .project.manifest.schemas.find((listedEntry) => listedEntry.name === made);

    if (entry === undefined || sim.model.has(entry.id)) {
      return;
    }

    stop();
    sim.created = entry.id;
    sim.model.set(entry.id, made);
    sim.fileOf.set(entry.id, entry.file);
  });
}

function pressCreate(sim: Sim) {
  const isBusy = isBusyOrWaiting(sim);

  sim.count += 1;
  const label = `create ${sim.count}`;

  sim.trace.push(label);

  if (isBusy) {
    sim.met.createdInTheQueue += 1;
  } else if (sim.world.now().leaveQuestion === null) {
    sim.running = 'create';
    sim.way = null;
  }

  void sim.world.session.create(`Z${sim.count}`).then((result) => {
    sim.trace.push(`${label}: ${result.ok}`);

    if (isBusy) {
      check(sim, !result.ok && result.error === null, 'a creation runs in the queue');
    } else if (!result.ok && result.error !== null) {
      sim.refused += 1;
    }
  });

  noteCreated(sim, `Z${sim.count}`);
}

function closeTheWindow(sim: Sim) {
  sim.trace.push('close the window');
  sim.met.windowClosed += 1;
  const already = [...sim.waiting];

  sim.closings += 1;

  if (sim.world.now().leaveQuestion !== null) {
    sim.way = null;
  }

  void sim.world.session.unsavedWork.flush().then(() => {
    sim.closings -= 1;
    check(
      sim,
      already.filter((line) => sim.waiting.includes(line)).length <= 1,
      'the window does not wait for what is confirmed',
    );
  });
}

/**
 * The action of the number 12 and below; `99` is the answer to the question that stands over everything else.
 * A promise only for what has to be waited for: a needless `await` between two steps would change every run.
 */
function takeAction(sim: Sim, act: number): Promise<void> | undefined {
  if (act === 99) {
    if (sim.random() < 0.5) {
      answer(sim);
    }
  } else if (act < 3) {
    confirm(sim, 'rename');
  } else if (act < 5) {
    confirm(sim, 'remove');
  } else if (act < 8) {
    choose(sim);
  } else if (act === 8) {
    pressLeave(sim);
  } else {
    return takeRareAction(sim, act);
  }
}

function takeRareAction(sim: Sim, act: number) {
  if (act === 9 || act === 10) {
    return edit(sim);
  }

  if (act === 11) {
    sim.trace.push('begin');
    pressBegin(sim);

    if (sim.random() < 0.3) {
      pressCreate(sim);
    }
  } else if (sim.random() < 0.4) {
    closeTheWindow(sim);
  }
}

/** What did not go because of a refusal is asked for again. */
function isAskedAgain(sim: Sim, act: number) {
  const { way } = sim;

  if (act === 99 || way === null) {
    return false;
  }

  return way.refused < sim.refused && way.to !== 'projects' && sim.random() < 0.4;
}

function releaseSome(sim: Sim) {
  while (sim.parked.length > 0 && sim.random() < 0.5) {
    sim.parked.splice(pick(sim, sim.parked.length), 1)[0]!();
  }
}

/** The question is over everything else. */
function nextAct(sim: Sim) {
  return sim.world.now().leaveQuestion === null ? pick(sim, 13) : 99;
}

function isLookedAt(sim: Sim) {
  return isFree(sim) || sim.seed % 2 === 0;
}

/** The steps of a run. Every `await` here is a wait of its own: see `takeAction`. */
export async function takeSteps(sim: Sim) {
  for (let step = 0; step < STEPS && !sim.hasLeft; step += 1) {
    if (isLookedAt(sim)) {
      await lookAround(sim);
    }

    if (sim.hasLeft) {
      break;
    }

    const act = nextAct(sim);

    // Sometimes asking again is the last word
    if (isAskedAgain(sim, act)) {
      choose(sim, sim.way!.to);

      if (sim.random() < 0.4) {
        break;
      }

      continue;
    }

    const pending = takeAction(sim, act);

    if (pending !== undefined) {
      await pending;
    }

    if (sim.random() < 0.6) {
      await calm(1 + pick(sim, 5));
    }

    releaseSome(sim);
  }

  // At once: a turn later the last release would still meet the refusals
  sim.isChaos = false;
}
