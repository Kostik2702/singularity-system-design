// @vitest-environment node
// What a run remembers, the session of its window and the waiting until the window is quiet.
import { createProjectSession } from '@/features/editor/screen/project-session';
import { memoryWorld } from '@tests/storage/stale-project/support';
import type { RawEntry, Seed, Window, World } from '@tests/storage/stale-project/support';

const SEEDS: Seed[] = ['x', 'y', 'z', 'v'].map((key) => ({
  id: `sch_${key}`,
  name: key,
  file: `schemas/${key}.json`,
  hasContracts: false,
}));

/** A schema that another program has taken away, as it lay. */
export interface Taken {
  entry: RawEntry;
  content: string;
}

export interface Run {
  world: World;
  storage: Window['storage'];
  session: ReturnType<typeof createProjectSession>;
  autosave: boolean;
  counts: Record<string, number>;
  /** The model: where the sheet of every schema belongs. */
  fileOf: Map<string, string>;
  away: Map<string, Taken>;
  /** Lost schemas whose sheet a refused save has put on the disk: their entry is still to come. */
  half: Set<string>;
  /** Lost schemas that the button was pressed for. */
  asked: Set<string>;
  wanted: Map<string, number>;
  waiting: string[];
  open: string | null;
  isHindered: boolean;
  /** The writes of `project.json` that were refused in the running action. */
  refusals: number;
  shownByModel: string[];
  shown: string[];
  window: string | null;
  place: number;
  /** A sheet that a save with nothing edited has changed. */
  changed: string | null;
}

export async function startRun(autosave: boolean, counts: Record<string, number>): Promise<Run> {
  const world = await memoryWorld(SEEDS);
  const { storage, project } = await world.open();
  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => autosave,
    onLeave: () => undefined,
  });

  session.start();

  return {
    world,
    storage,
    session,
    autosave,
    counts,
    fileOf: new Map(SEEDS.map((seed) => [seed.id, seed.file])),
    away: new Map(),
    half: new Set(),
    asked: new Set(),
    wanted: new Map(),
    waiting: [],
    open: null,
    isHindered: false,
    refusals: 0,
    shownByModel: [],
    shown: [],
    window: null,
    place: 100,
    changed: null,
  };
}

export function note(run: Run, key: string) {
  run.counts[key] = (run.counts[key] ?? 0) + 1;
}

export function now(run: Run) {
  return run.session.getSnapshot();
}

export async function quiet(run: Run) {
  for (let calm = 0; calm < 6;) {
    const { length } = run.storage.log;

    await new Promise<void>((done) => setImmediate(done));
    const { isBusy, session: open } = now(run);
    const isStill = run.storage.log.length === length && !isBusy;

    calm = isStill && open?.persistence.status !== 'saving' ? calm + 1 : 0;
  }
}

export function openId(run: Run) {
  return now(run).session?.schemaId ?? null;
}

export function dirtyNow(run: Run) {
  return now(run).session?.store.getState().hasUnsavedSchema ? openId(run) : null;
}

export async function settleQuestion(run: Run) {
  await quiet(run);

  if (now(run).leaveQuestion !== null) {
    run.session.answerLeave('save');
  }
}
