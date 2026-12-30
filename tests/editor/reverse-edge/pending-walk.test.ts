// No step of the contracts is in the history while a reversal waits for the document, so undo in the contracts view has
// nothing to take then. Random walks over the session of a project with fixed seeds.
import { expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import '@/editor/core/contract-commands';
import { blankSchema } from '@/model/fixtures';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { serializeContracts } from '@/storage/serialization';
import { contractsFileOf, createProject, createSchema, saveSchema } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage, type HeldCall } from '@/storage/testing/scripted-storage';
import { createProjectSession } from '@/features/editor/screen/project-session';

function now() {
  return new Date(2020, 0, 2, 12);
}

// a task of its own, without the least delay of a timer
function tick() {
  return new Promise<void>((resolve) => setImmediate(resolve));
}

function isContractsPath(path: string) {
  return path.endsWith('.contracts.json');
}

// far above any real load of the lazy chunk, and under the limit of the test: a wait that never ends says so
const WAIT_LIMIT_MS = 15_000;

async function within(event: Promise<void>, what: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${what}: not within ${WAIT_LIMIT_MS} ms`)),
      WAIT_LIMIT_MS,
    );
  });

  try {
    await Promise.race([event, late]);
  } finally {
    clearTimeout(timer);
  }
}

function seededRandom(seed: number) {
  let state = seed >>> 0;

  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;

    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

const seen = {
  waits: 0,
  waitsWithHistory: 0,
  leavesWithSteps: 0,
  released: 0,
  blocked: 0,
  startOvers: 0,
  savedWithSteps: 0,
  redoSteps: 0,
  ready: 0,
  nulls: 0,
  writeFails: 0,
  drains: 0,
};

async function walk(seed: number) {
  const random = seededRandom(seed);
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = unwrap(await createProject(storage, { root: '/p', name: 'Chat' }, { now }));
  const first = unwrap(
    await createSchema({ adapter: storage, project: created }, 'Alpha', { now }),
  );
  const schema = blankSchema({
    id: first.schema.id,
    name: 'Alpha',
    nodes: ['a', 'b', 'c'].map((id) => ({ id, type: 'service', name: id })),
    edges: [
      { id: 'e1', type: 'http', from: { node: 'a' }, to: { node: 'b' }, contractCount: 3 },
      { id: 'e4', type: 'http', from: { node: 'b' }, to: { node: 'c' } },
    ],
    layout: {
      nodes: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, c: { x: 200, y: 0 } },
      edges: { e1: { waypoints: [] }, e4: { waypoints: [] } },
    },
  });
  const project = unwrap(
    await saveSchema({ adapter: storage, project: first.project }, schema, { now }),
  );
  const good = serializeContracts({
    formatVersion: 1,
    schemaId: first.schema.id,
    edges: {
      e1: [1, 2, 3].map((i) => ({ id: `c${i}`, form: 'http', method: 'GET', path: `/${i}` })),
    },
  } as unknown as ContractsFile);
  const contractsPath = storage.join(
    project.dir,
    contractsFileOf(project.manifest.schemas[0]!.file),
  );

  await storage.writeText(contractsPath, good);
  const isAutosaveOn = random() < 0.5;
  const ctl = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => isAutosaveOn,
    onLeave: () => undefined,
  });

  ctl.start();

  for (let i = 0; i < 50 && ctl.getSnapshot().session === null; i += 1) {
    await tick();
  }

  const { store, contracts, persistence } = ctl.getSnapshot().session!;
  const stateOf = () => store.getState();
  let isPending = false;
  // resolves when the latest wait of a reversal is over
  let waitOver: Promise<void> = Promise.resolve();
  let isInView = false;
  let held: HeldCall | null = null;
  let names = 0;
  const trace: string[] = [];
  const check = () => {
    const state = stateOf();
    const where = `seed ${seed}: ${trace.join(' ')}`;

    if (isPending) {
      expect(state.contracts.kind, where).not.toBe('ready');
    }

    if (state.contracts.kind === 'ready') {
      seen.ready += 1;
    } else {
      for (const scope of [state.undoScope, state.redoScope]) {
        if (scope !== null) {
          expect(scope.kind, where).toBe('schema');
        }
      }
    }
  };

  // undo everything, redo everything: a step of the contracts under any other step throws without the document
  const drain = () => {
    if (stateOf().contracts.kind === 'ready') {
      return;
    }

    seen.drains += 1;
    let back = 0;

    while (stateOf().canRedo) {
      stateOf().redo();
    }

    while (stateOf().canUndo) {
      stateOf().undo();
      back += 1;
    }

    while (back-- > 0) {
      stateOf().redo();
    }
  };

  const ops: [string, () => unknown][] = [
    [
      'enter',
      () => {
        isInView = true;
        void contracts.enter().catch(() => undefined);
      },
    ],
    [
      'leave',
      () => {
        if (!isInView) {
          return;
        }

        const state = stateOf();

        if (
          state.contracts.kind === 'ready' &&
          (state.undoScope?.kind === 'contracts' || state.redoScope?.kind === 'contracts')
        ) {
          seen.leavesWithSteps += 1;
        }

        isInView = false;
        contracts.leave();

        if (state.contracts.kind === 'ready' && stateOf().contracts.kind === 'unloaded') {
          seen.released += 1;
        }
      },
    ],
    [
      'retry',
      () => {
        if (isInView) {
          void contracts.retry().catch(() => undefined);
        }
      },
    ],
    [
      'startOver',
      () => {
        if (stateOf().contracts.kind !== 'blocked') {
          return;
        }

        seen.startOvers += 1;
        void contracts.startOver().catch(() => undefined);
      },
    ],
    [
      'remove',
      () => {
        const phase = stateOf().contracts;
        const contractsFile =
          phase.kind === 'ready'
            ? (phase.doc.edges['e1']?.[0] as { id: string } | undefined)
            : undefined;

        if (isInView && contractsFile) {
          stateOf().dispatch({
            type: 'removeContract',
            edgeId: 'e1',
            contractId: contractsFile.id,
          });
        }
      },
    ],
    [
      'name',
      () => {
        names += 1;

        return stateOf().dispatch({ type: 'updateNode', id: 'a', patch: { name: `n${names}` } });
      },
    ],
    [
      'del',
      () => {
        if (!isInView && random() < 0.3) {
          stateOf().dispatch({ type: 'removeEdges', ids: ['e1'] });
        }
      },
    ],
    [
      'undo',
      () => {
        if (!isPending && stateOf().canUndo) {
          stateOf().undo();

          if (stateOf().redoScope?.kind !== 'schema') {
            seen.redoSteps += 1;
          }
        }
      },
    ],
    [
      'redo',
      () => {
        if (!isPending && stateOf().canRedo) {
          stateOf().redo();
        }
      },
    ],
    [
      'save',
      () => {
        if (stateOf().undoScope?.kind === 'contracts') {
          seen.savedWithSteps += 1;
        }

        void persistence.save();
      },
    ],
    [
      'hold',
      () => {
        held ??= storage.hold('readText', isContractsPath);
      },
    ],
    [
      'free',
      () => {
        if (random() < 0.3) {
          held?.fail();
        } else {
          held?.release();
        }

        held = null;
      },
    ],
    [
      'failC',
      () => {
        seen.writeFails += 1;
        storage.failOn('writeText', { match: isContractsPath });
      },
    ],
    ['bad', () => storage.inner.writeText(contractsPath, '{ bad')],
    ['good', () => storage.inner.writeText(contractsPath, good)],
    [
      'reverse',
      () => {
        if (isInView || isPending) {
          return;
        }

        const step = (phase: { kind: string }) => {
          if (phase.kind === 'blocked') {
            seen.blocked += 1;

            return true;
          }

          stateOf().dispatch({ type: 'reverseEdge', id: random() < 0.7 ? 'e1' : 'e4' });

          return true;
        };

        if (stateOf().contracts.kind === 'ready') {
          step(stateOf().contracts);

          return;
        }

        isPending = true;
        seen.waits += 1;

        if (stateOf().canUndo || stateOf().canRedo) {
          seen.waitsWithHistory += 1;
        }

        waitOver = new Promise((over) => {
          void contracts
            .withContracts(step)
            .then((isApplied) => {
              if (isApplied === null) {
                seen.nulls += 1;
              }
            })
            .finally(() => {
              isPending = false;
              over();
            });
        });
      },
    ],
  ];

  for (let i = 0; i < 60; i += 1) {
    const [name, run] = ops[Math.floor(random() * ops.length)]!;

    trace.push(name);
    await run();

    if (random() < 0.6) {
      await tick();
    } else {
      await Promise.resolve();
    }

    if (random() < 0.6) {
      await tick();
      await tick();
    }

    // looked at where the user could press a key: between tasks
    await tick();
    check();

    if (random() < 0.1 && !isPending) {
      drain();
    }
  }

  (held as HeldCall | null)?.release();
  // the first load of the lazy chunk of the contracts is real I/O of the runner: no number of ticks bounds it
  await within(waitOver, `seed ${seed}: the wait ended`);

  for (let i = 0; i < 10; i += 1) {
    await tick();
  }

  expect(isPending, `seed ${seed}: the wait ended`).toBe(false);
  check();
  drain();
  storage.clearFailures();
  ctl.dispose();
}

it('session of a project, 400 random walks: no step of the contracts is in the history while a reversal waits', async () => {
  for (let seed = 1; seed <= 400; seed += 1) {
    await walk(seed);
  }

  // the walks did meet every situation the claim is about
  for (const [key, value] of Object.entries(seen)) {
    if (key !== 'nulls') {
      expect(value, key).toBeGreaterThan(0);
    }
  }
}, 60_000);
