// @vitest-environment node
// Random runs through the session: schemas are taken away and put back while the person works.
// A simple model of the disk before and after each step says how many windows «saved separately» each schema gets.
import { expect, it } from 'vitest';
import { isLostBarShown, createProjectSession } from '@/features/editor/screen/project-session';
import { StorageError } from '@/storage/errors';
import { memoryWorld } from '@tests/storage/stale-project/support';
import type { RawEntry, Seed } from '@tests/storage/stale-project/support';

function mulberry32(seed: number): () => number {
  let state = seed;

  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);

    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

const SEEDS: Seed[] = ['x', 'y', 'z', 'v'].map((key) => ({
  id: `sch_${key}`,
  name: key,
  file: `schemas/${key}.json`,
  hasContracts: false,
}));
const KINDS = [
  'take',
  'take',
  'put',
  'put other',
  'put files',
  'put entry',
  'erase file',
  'erase entry',
  'edit',
  'edit',
  'edit',
  'save',
  'save',
  'save',
  'open',
  'open',
  'create',
  'rename',
  'delete',
  'button',
  'button',
  'refuse the record',
  'refuse the sheet',
  'hinder',
  'hinder',
  'free',
  'keep',
  'keep',
] as const;

interface Step {
  kind: (typeof KINDS)[number];
  /** Which schema, by a number that the step takes modulo what there is. */
  at: number;
}

function draw(random: () => number): Step {
  return {
    kind: KINDS[Math.floor(random() * KINDS.length)]!,
    at: Math.floor(random() * 1000),
  };
}

interface Taken {
  entry: RawEntry;
  content: string;
}

interface Turn extends Step {
  entries: RawEntry[];
  listed: readonly { id: string; name: string }[];
}

interface Action {
  dirty: string | null;
  pressed: string | null;
  /** The schema the step asks for: one that is away is refused, and the refusal names all that are. */
  target: string | null;
  isOpening: boolean;
}

interface Seen {
  action: Action;
  before: Map<string, boolean>;
  recorded: Set<string>;
  hasLearned: boolean;
  hasNamedAll: boolean;
  alone: string | null;
}

type Calls = readonly { path: string }[];

function pickAt<Item>(all: readonly Item[], at: number): Item | undefined {
  return all[at % all.length];
}

function turn() {
  return new Promise<void>((done) => setImmediate(done));
}

async function run(steps: readonly Step[], autosave: boolean, counts: Record<string, number>) {
  const note = (key: string) => {
    counts[key] = (counts[key] ?? 0) + 1;

    return counts[key];
  };

  const world = await memoryWorld(SEEDS);
  const { storage, project } = await world.open();
  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => autosave,
    onLeave: () => undefined,
  });

  session.start();
  const now = () => session.getSnapshot();
  const quiet = async () => {
    for (let calm = 0; calm < 6;) {
      const { length } = storage.log;

      await turn();
      const { isBusy, session: open } = now();
      const isStill = storage.log.length === length && !isBusy;

      calm = isStill && open?.persistence.status !== 'saving' ? calm + 1 : 0;
    }
  };

  await quiet();

  // the disk, as it lies
  const sheet = async (file: string) => {
    const isThere = await world.has(file);

    if (!isThere) {
      return null;
    }

    return JSON.parse(await world.get(file)) as {
      id: string;
      layout: { nodes: { n_1?: { x: number } } };
    };
  };

  const recordOf = async (id: string) =>
    (await world.entries()).find((listedEntry) => listedEntry.id === id);
  /** Lost: no entry, and its file is not there or is another's. */
  const isLost = async (id: string, file: string) => {
    const record = await recordOf(id);

    if (record !== undefined) {
      return false;
    }

    const found = await sheet(file);

    return found?.id !== id;
  };

  // the model
  const fileOf = new Map(SEEDS.map((seed) => [seed.id, seed.file]));
  const away = new Map<string, { entry: RawEntry; content: string }>();
  /** Lost schemas whose sheet a refused save has put on the disk: their entry is still to come. */
  const half = new Set<string>();
  /** Lost schemas that the button was pressed for. */
  const asked = new Set<string>();
  const wanted = new Map<string, number>();
  let waiting: string[] = [];
  let open: string | null = null;
  let isHindered = false;
  /** The writes of `project.json` that were refused in the running action. */
  let refusals = 0;
  const shownByModel: string[] = [];
  const shown: string[] = [];
  let window: string | null = null;
  let place = 100;

  const look = () => {
    const isFailed = now().session?.persistence.status === 'error';

    if (isHindered || isFailed) {
      return;
    }

    if (open === null && waiting.length > 0) {
      shownByModel.push((open = waiting[0]!));
    }

    const next = now().returned[0];

    if (window === null && next !== undefined) {
      shown.push((window = next));
    }
  };

  const close = () => {
    if (window !== null) {
      session.takeReturned(window);
    }

    waiting = waiting.filter((id) => id !== open);
    window = null;
    open = null;
  };

  const lostNow = async (ids: string[]) => {
    const lostIds = new Map<string, boolean>();

    for (const id of ids) {
      lostIds.set(id, await isLost(id, fileOf.get(id)!));
    }

    return lostIds;
  };

  const isStillAway = async (id: string | null) => {
    if (id === null || !fileOf.has(id)) {
      return false;
    }

    return isLost(id, fileOf.get(id)!);
  };

  const noteReturn = (id: string) => {
    note('returned');

    if (half.has(id)) {
      note('returned by a repeat');
    }

    if (waiting.includes(id)) {
      note('merged');
    } else {
      waiting.push(id);
    }
  };

  const isReturn = (id: string, { action, recorded, before }: Seen) => {
    const isBack = !recorded.has(id) && (before.get(id) || half.has(id));
    const isOwnSave = action.dirty === id || half.has(id);

    return isBack && !asked.has(id) && isOwnSave;
  };

  const followEntry = (entry: RawEntry, seen: Seen) => {
    const { id } = entry;
    const { pressed } = seen.action;

    if (isReturn(id, seen)) {
      noteReturn(id);
    }

    fileOf.set(id, entry.file);

    // a button whose save was refused is still remembered, so the repeat of it is silent too
    if (seen.hasLearned || (pressed === id && now().session?.persistence.status === 'saved')) {
      half.delete(id);
      asked.delete(id);
    }
  };

  const followAway = async (id: string, seen: Seen) => {
    // the window has learned that it is away again
    if (!seen.hasNamedAll && id !== seen.alone) {
      return;
    }

    const isAway = await isLost(id, fileOf.get(id)!);

    if (!isAway) {
      return;
    }

    if (waiting.includes(id)) {
      note('taken away while it waited');
    }

    waiting = waiting.filter((other) => other !== id);

    if (open === id) {
      open = null;
    }
  };

  const followRefusedSave = async (id: string, seen: Seen) => {
    if (!seen.before.get(id)) {
      return;
    }

    const isAway = await isLost(id, fileOf.get(id)!);

    if (!isAway) {
      // the refusal says that it is away: the window waits for the entry
      half.add(id);
      waiting = waiting.filter((other) => other !== id);
    }
  };

  /** A refused rename, and an opening that has looked for the sheet in vain, name every schema that is away. */
  const isRefusedTarget = async ({ target, isOpening }: Action, calls: Calls) => {
    const hasRead = calls.some(
      (call) => target !== null && call.path.endsWith(fileOf.get(target!) ?? ' '),
    );
    const isAway = await isStillAway(target);

    const isNotOpened = isOpening && hasRead;

    return isAway || (isNotOpened && openId() !== target);
  };

  /** One action of the person, then what it did to the disk, told to the model. */
  const act = async (task: () => unknown, request: Partial<Action> & Pick<Action, 'dirty'>) => {
    const action: Action = { pressed: null, target: null, isOpening: false, ...request };
    const ids = [...fileOf.keys()];
    const before = await lostNow(ids);
    const recorded = new Set((await world.entries()).map((listedEntry) => listedEntry.id));

    if (action.pressed !== null) {
      asked.add(action.pressed);
    }

    const from = storage.log.length;

    refusals = 0;
    await task();
    await quiet();
    const calls = storage.log.slice(from);
    const writes = calls.filter(
      (call) => call.op === 'writeText' && call.path.endsWith('project.json'),
    );
    // a refused write of `project.json` names those that are away as well; only one that passed brings back or forgets
    const hasLooked = writes.length > 0;
    const hasLearned = writes.length > refusals;
    const isRefused = await isRefusedTarget(action, calls);
    // a refused save of a sheet names that schema alone
    const isDirtyAway = await isStillAway(action.dirty);
    const alone = isDirtyAway ? action.dirty : null;
    const after = await world.entries();
    const hasNamedAll = hasLooked || isRefused;
    const seen: Seen = { action, before, recorded, hasLearned, hasNamedAll, alone };

    for (const id of ids) {
      const entry = after.find((listedEntry) => listedEntry.id === id);

      if (entry === undefined) {
        await followRefusedSave(id, seen);
      } else {
        followEntry(entry, seen);
      }

      await followAway(id, seen);
    }

    if (window !== null && !now().returned.includes(window)) {
      window = null;
    }

    look();
  };

  const ownSheets = async () => {
    const lay = new Map<string, string>();

    for (const [id, file] of fileOf) {
      const found = await sheet(file);

      if (found?.id === id) {
        lay.set(file, await world.get(file));
      }
    }

    return lay;
  };

  const isFileKept = async (file: string, content: string) => {
    const isThere = await world.has(file);

    if (!isThere) {
      return false;
    }

    return (await world.get(file)) === content;
  };

  /** A save asked for with nothing edited: no sheet that lay there as the schema's own is another after it. */
  let changed: string | null = null;
  const saveAsked = async (task: () => unknown, pressed: string | null) => {
    const dirty = dirtyNow();
    const lay = dirty === null ? await ownSheets() : new Map<string, string>();
    const id = openId();

    if (dirty === null && pressed !== null && lay.has(fileOf.get(id!)!)) {
      note('pressed over a sheet that lies there');
    }

    await act(task, { dirty, pressed });

    for (const [file, content] of lay) {
      const isKept = await isFileKept(file, content);

      if (!isKept) {
        changed = `${file} was changed by a save with nothing edited`;
      }
    }
  };

  const openId = () => now().session?.schemaId ?? null;
  const dirtyNow = () => (now().session?.store.getState().hasUnsavedSchema ? openId() : null);
  const settleQuestion = async () => {
    await quiet();

    if (now().leaveQuestion !== null) {
      session.answerLeave('save');
    }
  };

  const refuse = (ends: string) => {
    storage.forget();
    storage.before({ op: 'writeText', ends, nth: 1 }, () => {
      if (ends === 'project.json') {
        refusals += 1;
      }

      throw new StorageError('io', 'refused', { path: ends });
    });
  };

  const awayNow = async () => {
    const all: [string, Taken][] = [];

    for (const one of away) {
      if (!fileOf.has(one[0])) {
        continue;
      }

      const record = await recordOf(one[0]);

      if (record === undefined) {
        all.push(one);
      }
    }

    return all;
  };

  const writeBack = async (kind: Step['kind'], { entry, content }: Taken) => {
    const other = content.replaceAll('Billing', `of the disk ${(place += 1)}`);

    if (kind !== 'put entry') {
      await world.put(entry.file, kind === 'put' ? content : other);
    }

    if (kind !== 'put files') {
      await world.edit((rest) => [...rest, entry]);
    }
  };

  const removeByAct = async (id: string) => {
    let isRemoved = false;

    await act(
      async () => {
        isRemoved = (await session.remove(id)).ok;

        return isRemoved;
      },
      { dirty: null },
    );

    return isRemoved;
  };

  const takeSchema = async ({ at, entries }: Turn) => {
    // the open one more often than the others
    const entry =
      entries.find((listedEntry) => at % 5 < 3 && listedEntry.id === openId()) ??
      pickAt(entries, at);

    if (!entry) {
      return;
    }

    const isThere = await world.has(entry.file);

    if (!isThere) {
      return;
    }

    away.set(entry.id, { entry, content: await world.get(entry.file) });
    await world.edit((all) => all.filter((listedEntry) => listedEntry.id !== entry.id));
    await world.remove(entry.file);
    half.delete(entry.id);
    wanted.delete(entry.id);

    return;
  };

  const putBack = async ({ kind, at }: Turn) => {
    const all = await awayNow();

    // the open one more often than the others
    const one = (at % 5 < 3 ? all.find(([id]) => id === openId()) : undefined) ?? pickAt(all, at);

    if (!one) {
      return;
    }

    const isTaken = await world.has(one[1].entry.file);

    if (isTaken) {
      return;
    }

    const [id, { entry, content }] = one;

    await writeBack(kind, { entry, content });

    note(`${kind}: done`);
    fileOf.set(id, entry.file);
    // the button pressed before stays in the memory of the window: it has not seen X there
    half.delete(id);
    wanted.delete(id);

    return;
  };

  const eraseFile = async ({ at, entries }: Turn) => {
    const entry = pickAt(entries, at);

    if (!entry) {
      return;
    }

    const isThere = await world.has(entry.file);

    if (!isThere) {
      return;
    }

    await world.remove(entry.file);
    wanted.delete(entry.id);

    return;
  };

  const eraseEntry = async ({ at, entries }: Turn) => {
    const entry = pickAt(entries, at);

    if (entry) {
      await world.edit((all) => all.filter((listedEntry) => listedEntry.id !== entry.id));
    }

    return;
  };

  const editSheet = () => {
    const current = now().session;

    if (current === null || current.store.getState().schema.nodes.length === 0) {
      return;
    }

    place += 8;
    current.store
      .getState()
      .dispatch({ type: 'moveNodes', moves: [{ id: 'n_1', x: place, y: 0 }] });
    wanted.set(current.schemaId, place);

    return;
  };

  const askSave = async () => {
    const current = now().session;

    if (current === null) {
      return;
    }

    const pressed =
      dirtyNow() === null && isLostBarShown(now(), { isAutosaveOn: autosave })
        ? current.schemaId
        : null;

    await saveAsked(() => current.persistence.save(), pressed);

    return;
  };

  const pressButton = async () => {
    if (now().session === null || !isLostBarShown(now(), { isAutosaveOn: autosave })) {
      return;
    }

    note('the button pressed');
    await saveAsked(() => session.saveLost(), openId());

    return;
  };

  const openSchema = async ({ at, listed }: Turn) => {
    const entry = pickAt(listed, at);

    if (!entry || entry.id === openId()) {
      return;
    }

    await act(async () => (session.select(entry.id), await settleQuestion()), {
      dirty: dirtyNow(),
      target: entry.id,
      isOpening: true,
    });

    return;
  };

  const createSchema = async ({ at, listed }: Turn) => {
    if (listed.length > 6) {
      return;
    }

    const known = new Set(fileOf.keys());

    await act(
      async () => {
        void session.create(`new ${at}`);
        await settleQuestion();
      },
      { dirty: dirtyNow() },
    );

    for (const listedEntry of await world.entries()) {
      if (!known.has(listedEntry.id)) {
        fileOf.set(listedEntry.id, listedEntry.file);
      }
    }

    return;
  };

  const renameSchema = async ({ at, listed }: Turn) => {
    const entry = pickAt(listed, at);

    if (entry) {
      await act(() => session.rename(entry.id, `${entry.name.slice(0, 6)}${at}`), {
        dirty: null,
        target: entry.id,
      });
    }

    return;
  };

  const deleteSchema = async ({ at, listed }: Turn) => {
    if (listed.length < 3) {
      return;
    }

    const entry = pickAt(listed, at)!;
    const isRemoved = await removeByAct(entry.id);

    if (!isRemoved) {
      return;
    }

    for (const all of [fileOf, away, wanted]) {
      all.delete(entry.id);
    }

    for (const all of [half, asked]) {
      all.delete(entry.id);
    }

    waiting = waiting.filter((id) => id !== entry.id);

    return;
  };

  const refuseSheet = () => {
    const id = openId();

    return id === null ? undefined : refuse(fileOf.get(id)!.split('/').pop()!);
  };

  const hinder = () => {
    // more often than it ends: a schema has the time to come back twice
    isHindered = true;
  };

  const free = () => {
    isHindered = false;
    look();
  };

  const keep = () => {
    close();
    look();
  };

  const actions: Record<Step['kind'], (turn: Turn) => unknown> = {
    take: takeSchema,
    put: putBack,
    'put other': putBack,
    'put files': putBack,
    'put entry': putBack,
    'erase file': eraseFile,
    'erase entry': eraseEntry,
    edit: editSheet,
    save: askSave,
    button: pressButton,
    open: openSchema,
    create: createSchema,
    rename: renameSchema,
    delete: deleteSchema,
    'refuse the record': () => refuse('project.json'),
    'refuse the sheet': refuseSheet,
    hinder,
    free,
    keep,
  };

  const step = async ({ kind, at }: Step) => {
    const entries = await world.entries();
    const listed = now().project.manifest.schemas;

    if (window !== null && kind !== 'keep' && !/^(take|put|erase)/.test(kind)) {
      return;
    }

    note(kind);
    await actions[kind]({ kind, at, entries, listed });
  };

  const wrong = async (): Promise<string | null> => {
    const { returned } = now();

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
  };

  const saveWhatIsLeft = async () => {
    for (let i = 0; i < 2; i += 1) {
      const current = now().session;

      if (current !== null && current.persistence.status !== 'saved') {
        await act(() => current.persistence.save(), { dirty: dirtyNow() });
      }
    }
  };

  const isListed = (id: string) =>
    now().project.manifest.schemas.some((listedEntry) => listedEntry.id === id);

  const otherOnDisk = async () => {
    let last: { id: string } | undefined;

    for (const listedEntry of await world.entries()) {
      if (listedEntry.id === openId() || now().removed.has(listedEntry.id)) {
        continue;
      }

      const found = await sheet(listedEntry.file);

      if (found?.id === listedEntry.id) {
        last ??= listedEntry;
      }
    }

    return last !== undefined && isListed(last.id) ? last : undefined;
  };

  // a schema whose file is there: its rename is a write that passes
  const renameAnother = async () => {
    const last = await otherOnDisk();

    if (last === undefined) {
      note('nothing to rename');
    } else {
      await act(() => session.rename(last.id, 'the end'), { dirty: null });
    }

    return last;
  };

  const areWindowsEnded = () => {
    for (let i = 0; window !== null || open !== null; i += 1) {
      if (i > 8) {
        return false;
      }

      close();
      look();
    }

    return true;
  };

  const wrongList = async () => {
    const onDisk = (await world.entries()).map((listedEntry) => listedEntry.id);
    const list = now().project.manifest.schemas.map((listedEntry) => listedEntry.id);
    const current = openId();
    const own = current !== null && !onDisk.includes(current) ? [current] : [];

    if ([...list].sort().join() !== [...onDisk, ...own].sort().join()) {
      return `the end: the list ${list.join()}, the disk ${onDisk.join()}`;
    }

    if (own.length === 0) {
      return null;
    }

    const isAway = await isLost(own[0]!, fileOf.get(own[0]!)!);

    return isAway ? null : 'the end: open, not lost, no entry';
  };

  const wrongEdits = async (hasRenamed: boolean) => {
    const onDisk = (await world.entries()).map((listedEntry) => listedEntry.id);

    for (const [id, x] of wanted) {
      if (hasRenamed && !onDisk.includes(id)) {
        return `the end: the edited ${id} has no entry`;
      }

      const savedX = (await sheet(fileOf.get(id)!))?.layout.nodes.n_1?.x;

      if (savedX !== x) {
        return `the end: the edit of ${id} is not on the disk: ${savedX}, wanted ${x}`;
      }
    }

    return null;
  };

  // nothing is in the way any more: what is unsaved is saved, one more write, every window answered
  const finish = async (): Promise<string | null> => {
    storage.forget();
    isHindered = false;
    await saveWhatIsLeft();
    const last = await renameAnother();

    look();

    if (!areWindowsEnded()) {
      return 'the windows do not end';
    }

    const why = await wrong();

    if (why !== null) {
      return `the end: ${why}`;
    }

    if (now().returned.length > 0) {
      return `the end: a window is stuck: ${now().returned.join()}`;
    }

    const whyList = last === undefined ? null : await wrongList();

    return whyList ?? wrongEdits(last !== undefined);
  };

  for (const [i, one] of steps.entries()) {
    await step(one);
    const why = await wrong();

    if (why !== null) {
      return `step ${i} (${one.kind}): ${why}`;
    }
  }

  const whyEnd = await finish();

  if (whyEnd !== null) {
    return whyEnd;
  }

  counts['windows'] = (counts['windows'] ?? 0) + shown.length;

  return null;
}

const RUNS = Number(process.env.ACC_RUNS ?? 2000);
const SEED = Number(process.env.ACC_SEED ?? 835);

it(
  `${RUNS} random runs of 40 steps lose no schema, no edit and no message`,
  { timeout: 600_000 },
  async () => {
    const random = mulberry32(SEED);
    const counts: Record<string, number> = {};

    for (let index = 0; index < RUNS; index += 1) {
      const autosave = random() < 0.5;
      let steps = Array.from({ length: 40 }, () => draw(random));
      let why = await run(steps, autosave, counts);

      if (why === null) {
        continue;
      }

      for (let i = 0; i < steps.length;) {
        const shorter = steps.toSpliced(i, 1);
        const again = await run(shorter, autosave, {});

        if (again === null) {
          i += 1;
        } else {
          [steps, why] = [shorter, again];
        }
      }

      expect.fail(
        `seed ${SEED}, run ${index}, autosave ${autosave}: ${why}\n${steps.map((step) => `${step.kind} ${step.at}`).join('\n')}`,
      );
    }

    if (process.env.ACC_COUNTS) {
      console.log(JSON.stringify(counts));
    }

    for (const [key, least] of [
      ['windows', RUNS / 4],
      ['merged', RUNS / 500],
      ['returned by a repeat', RUNS / 50],
      ['the button pressed', RUNS / 20],
      ['taken away while it waited', RUNS / 100],
      ['pressed over a sheet that lies there', RUNS / 100],
    ] as const) {
      expect(counts[key] ?? 0, key).toBeGreaterThanOrEqual(least);
    }
  },
);
