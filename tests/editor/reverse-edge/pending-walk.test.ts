// SSD-753: no step of the contracts is in the history while a reversal waits for the document (why undo in the
// contracts view has nothing to take then). Random walks over the session of a project, the seeds are fixed.
import { expect, it } from 'vitest';
import type { ContractsFile } from '../../../src/common/types/model/contracts/contracts-file';
import '../../../src/editor/core/contract-commands';
import { blankSchema } from '../../../src/model/fixtures';
import { MemoryStorage } from '../../../src/storage/adapters/memory/memory-storage';
import { serializeContracts } from '../../../src/storage/serialization';
import {
  contractsFileOf,
  createProject,
  createSchema,
  saveSchema,
} from '../../../src/storage/projects';
import { unwrap } from '../../../src/storage/testing/results';
import { ScriptedStorage, type HeldCall } from '../../../src/storage/testing/scripted-storage';
import { createProjectSession } from '../../../src/features/editor/screen/project-session';

const NOW = () => new Date(2020, 0, 2, 12);
// a task of its own, without the least delay of a timer
const tick = () => new Promise<void>((r) => setImmediate(r));
const isC = (p: string) => p.endsWith('.contracts.json');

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

function rng(seed: number) {
  let s = seed >>> 0;

  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;

    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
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
  const rand = rng(seed);
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = unwrap(await createProject(storage, '/p', 'Chat', { now: NOW }));
  const first = unwrap(await createSchema(storage, created, 'Alpha', { now: NOW }));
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
  const project = unwrap(await saveSchema(storage, first.project, schema, { now: NOW }));
  const good = serializeContracts({
    formatVersion: 1,
    schemaId: first.schema.id,
    edges: {
      e1: [1, 2, 3].map((i) => ({ id: `c${i}`, form: 'http', method: 'GET', path: `/${i}` })),
    },
  } as unknown as ContractsFile);
  const cPath = storage.join(project.dir, contractsFileOf(project.manifest.schemas[0]!.file));

  await storage.writeText(cPath, good);
  const auto = rand() < 0.5;
  const ctl = createProjectSession({
    storage,
    initial: project,
    getAutosave: () => auto,
    onLeave: () => undefined,
  });

  ctl.start();

  for (let i = 0; i < 50 && ctl.getSnapshot().session === null; i += 1) {
    await tick();
  }

  const { store, contracts, persistence } = ctl.getSnapshot().session!;
  const st = () => store.getState();
  let pending = false;
  // resolves when the latest wait of a reversal is over
  let waitOver: Promise<void> = Promise.resolve();
  let inView = false;
  let held: HeldCall | null = null;
  let names = 0;
  const trace: string[] = [];
  const check = () => {
    const s = st();
    const where = `seed ${seed}: ${trace.join(' ')}`;

    if (pending) {
      expect(s.contracts.kind, where).not.toBe('ready');
    }

    if (s.contracts.kind !== 'ready') {
      for (const scope of [s.undoScope, s.redoScope]) {
        if (scope !== null) {
          expect(scope.kind, where).toBe('schema');
        }
      }
    } else {
      seen.ready += 1;
    }
  };

  // undo everything, redo everything: a step of the contracts under any other step throws without the document
  const drain = () => {
    if (st().contracts.kind === 'ready') {
      return;
    }

    seen.drains += 1;
    let back = 0;

    while (st().canRedo) {
      st().redo();
    }

    while (st().canUndo) {
      st().undo();
      back += 1;
    }

    while (back-- > 0) {
      st().redo();
    }
  };

  const ops: [string, () => unknown][] = [
    [
      'enter',
      () => {
        inView = true;
        void contracts.enter().catch(() => undefined);
      },
    ],
    [
      'leave',
      () => {
        if (!inView) {
          return;
        }

        const s = st();

        if (
          s.contracts.kind === 'ready' &&
          (s.undoScope?.kind === 'contracts' || s.redoScope?.kind === 'contracts')
        ) {
          seen.leavesWithSteps += 1;
        }

        inView = false;
        contracts.leave();

        if (s.contracts.kind === 'ready' && st().contracts.kind === 'unloaded') {
          seen.released += 1;
        }
      },
    ],
    [
      'retry',
      () => {
        if (inView) {
          void contracts.retry().catch(() => undefined);
        }
      },
    ],
    [
      'startOver',
      () => {
        if (st().contracts.kind !== 'blocked') {
          return;
        }

        seen.startOvers += 1;
        void contracts.startOver().catch(() => undefined);
      },
    ],
    [
      'remove',
      () => {
        const p = st().contracts;
        const c =
          p.kind === 'ready' ? (p.doc.edges['e1']?.[0] as { id: string } | undefined) : undefined;

        if (inView && c) {
          st().dispatch({ type: 'removeContract', edgeId: 'e1', contractId: c.id });
        }
      },
    ],
    [
      'name',
      () => st().dispatch({ type: 'updateNode', id: 'a', patch: { name: `n${(names += 1)}` } }),
    ],
    [
      'del',
      () => {
        if (!inView && rand() < 0.3) {
          st().dispatch({ type: 'removeEdges', ids: ['e1'] });
        }
      },
    ],
    [
      'undo',
      () => {
        if (!pending && st().canUndo) {
          st().undo();

          if (st().redoScope?.kind !== 'schema') {
            seen.redoSteps += 1;
          }
        }
      },
    ],
    [
      'redo',
      () => {
        if (!pending && st().canRedo) {
          st().redo();
        }
      },
    ],
    [
      'save',
      () => {
        if (st().undoScope?.kind === 'contracts') {
          seen.savedWithSteps += 1;
        }

        void persistence.save();
      },
    ],
    [
      'hold',
      () => {
        held ??= storage.hold('readText', isC);
      },
    ],
    [
      'free',
      () => {
        if (rand() < 0.3) {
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
        storage.failOn('writeText', isC);
      },
    ],
    ['bad', () => storage.inner.writeText(cPath, '{ bad')],
    ['good', () => storage.inner.writeText(cPath, good)],
    [
      'reverse',
      () => {
        if (inView || pending) {
          return;
        }

        const step = (phase: { kind: string }) => {
          if (phase.kind === 'blocked') {
            seen.blocked += 1;

            return true;
          }

          st().dispatch({ type: 'reverseEdge', id: rand() < 0.7 ? 'e1' : 'e4' });

          return true;
        };

        if (st().contracts.kind === 'ready') {
          return void step(st().contracts);
        }

        pending = true;
        seen.waits += 1;

        if (st().canUndo || st().canRedo) {
          seen.waitsWithHistory += 1;
        }

        waitOver = new Promise((over) => {
          void contracts
            .withContracts(step)
            .then((r) => {
              if (r === null) {
                seen.nulls += 1;
              }
            })
            .finally(() => {
              pending = false;
              over();
            });
        });
      },
    ],
  ];

  for (let i = 0; i < 60; i += 1) {
    const [name, run] = ops[Math.floor(rand() * ops.length)]!;

    trace.push(name);
    await run();

    if (rand() < 0.6) {
      await tick();
    } else {
      await Promise.resolve();
    }

    if (rand() < 0.6) {
      await tick();
      await tick();
    }

    // looked at where the user could press a key: between tasks
    await tick();
    check();

    if (rand() < 0.1 && !pending) {
      drain();
    }
  }

  (held as HeldCall | null)?.release();
  // the first load of the lazy chunk of the contracts is real I/O of the runner: no number of ticks bounds it
  await within(waitOver, `seed ${seed}: the wait ended`);

  for (let i = 0; i < 10; i += 1) {
    await tick();
  }

  expect(pending, `seed ${seed}: the wait ended`).toBe(false);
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
  for (const [k, v] of Object.entries(seen)) {
    if (k !== 'nulls') {
      expect(v, k).toBeGreaterThan(0);
    }
  }
}, 60_000);
