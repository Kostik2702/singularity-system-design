// @vitest-environment node
// SSD-835 (tester), S-37: random runs through the session. Outside, schemas are taken away and put back, whole or by
// half (the sheet without its entry, the entry without its sheet), as they were or other; here the person edits, saves, opens, creates, renames, deletes, presses the button of the bar; a write is
// refused; a hindrance begins and ends. A simple model, made of nothing but the disk before and after a step, says how
// many windows «saved separately» each schema gets. The window is played by the test: it takes the oldest of
// `returned` when nothing is in the way, as the screen does. A save with nothing edited changes no sheet that lies there.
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
  contracts: false,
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
      const { isBusy: busy, session: open } = now();

      calm =
        storage.log.length === length && !busy && open?.persistence.status !== 'saving'
          ? calm + 1
          : 0;
    }
  };

  await quiet();

  // the disk, as it lies
  const sheet = async (file: string) => {
    if (!(await world.has(file))) {
      return null;
    }

    return JSON.parse(await world.get(file)) as {
      id: string;
      layout: { nodes: { n_1?: { x: number } } };
    };
  };

  const recordOf = async (id: string) =>
    (await world.entries()).find((listedEntry) => listedEntry.id === id);
  /** «Пропала»: no entry, and its file is not there or is another's. */
  const lost = async (id: string, file: string) =>
    (await recordOf(id)) === undefined && (await sheet(file))?.id !== id;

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
  let hindered = false;
  /** The writes of `project.json` that were refused in the running action. */
  let refusals = 0;
  const shownByModel: string[] = [];
  const shown: string[] = [];
  let window: string | null = null;
  let place = 100;

  const look = () => {
    const failed = now().session?.persistence.status === 'error';

    if (hindered || failed) {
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
    window = open = null;
  };

  /** One action of the person, then what it did to the disk, told to the model. */
  const act = async (
    task: () => unknown,
    dirty: string | null,
    pressed: string | null = null,
    /** The schema the step asks for: one that is away is refused, and the refusal names all that are. */
    target: string | null = null,
    opens = false,
  ) => {
    const ids = [...fileOf.keys()];
    const before = new Map<string, boolean>();

    for (const id of ids) {
      before.set(id, await lost(id, fileOf.get(id)!));
    }

    const recorded = new Set((await world.entries()).map((listedEntry) => listedEntry.id));

    if (pressed !== null) {
      asked.add(pressed);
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
    const looked = writes.length > 0;
    const learned = writes.length > refusals;
    const stillAway = async (id: string | null) =>
      id !== null && fileOf.has(id) && (await lost(id, fileOf.get(id)!));
    // a refused rename, and an opening that has looked for the sheet in vain, name every schema that is away
    const read = calls.some(
      (call) => target !== null && call.path.endsWith(fileOf.get(target) ?? ' '),
    );
    const refused = (await stillAway(target)) || (opens && read && openId() !== target);
    // a refused save of a sheet names that schema alone
    const alone = (await stillAway(dirty)) ? dirty : null;
    const after = await world.entries();

    for (const id of ids) {
      const entry = after.find((listedEntry) => listedEntry.id === id);

      if (entry !== undefined) {
        const back = !recorded.has(id) && (before.get(id) || half.has(id));

        if (back && !asked.has(id) && (dirty === id || half.has(id))) {
          note('returned');

          if (half.has(id)) {
            note('returned by a repeat');
          }

          if (waiting.includes(id)) {
            note('merged');
          } else {
            waiting.push(id);
          }
        }

        fileOf.set(id, entry.file);

        // a button whose save was refused is still remembered: the repeat of it is silent too (FR-20)
        if (learned || (pressed === id && now().session?.persistence.status === 'saved')) {
          half.delete(id);
          asked.delete(id);
        }
      } else if (before.get(id) && !(await lost(id, fileOf.get(id)!))) {
        // the refusal says that it is away: the window waits for the entry
        half.add(id);
        waiting = waiting.filter((other) => other !== id);
      }

      // the window has learned that it is away again
      if ((looked || refused || id === alone) && (await lost(id, fileOf.get(id)!))) {
        if (waiting.includes(id)) {
          note('taken away while it waited');
        }

        waiting = waiting.filter((other) => other !== id);

        if (open === id) {
          open = null;
        }
      }
    }

    if (window !== null && !now().returned.includes(window)) {
      window = null;
    }

    look();
  };

  /** A save asked for with nothing edited: no sheet that lay there as the schema's own is another after it. */
  let changed: string | null = null;
  const saveAsked = async (task: () => unknown, pressed: string | null) => {
    const dirty = dirtyNow();
    const lay = new Map<string, string>();

    if (dirty === null) {
      for (const [id, file] of fileOf) {
        if ((await sheet(file))?.id === id) {
          lay.set(file, await world.get(file));
        }
      }
    }

    const id = openId();

    if (dirty === null && pressed !== null && lay.has(fileOf.get(id!)!)) {
      note('pressed over a sheet that lies there');
    }

    await act(task, dirty, pressed);

    for (const [file, content] of lay) {
      if (!(await world.has(file)) || (await world.get(file)) !== content) {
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

  const step = async ({ kind, at }: Step) => {
    const entries = await world.entries();
    const pick = <Item>(all: readonly Item[]): Item | undefined => all[at % all.length];
    const listed = now().project.manifest.schemas;

    if (window !== null && kind !== 'keep' && !/^(take|put|erase)/.test(kind)) {
      return;
    }

    note(kind);

    switch (kind) {
      case 'take': {
        // the open one more often than the others
        const entry =
          entries.find((listedEntry) => at % 5 < 3 && listedEntry.id === openId()) ?? pick(entries);

        if (!entry || !(await world.has(entry.file))) {
          return;
        }

        away.set(entry.id, { entry, content: await world.get(entry.file) });
        await world.edit((all) => all.filter((listedEntry) => listedEntry.id !== entry.id));
        await world.remove(entry.file);
        half.delete(entry.id);
        wanted.delete(entry.id);

        return;
      }

      case 'put':
      case 'put other':
      case 'put files':
      case 'put entry': {
        const all: [string, { entry: RawEntry; content: string }][] = [];

        for (const one of away) {
          if (fileOf.has(one[0]) && (await recordOf(one[0])) === undefined) {
            all.push(one);
          }
        }

        // the open one more often than the others
        const one = (at % 5 < 3 ? all.find(([id]) => id === openId()) : undefined) ?? pick(all);

        if (!one || (await world.has(one[1].entry.file))) {
          return;
        }

        const [id, { entry, content }] = one;
        const other = content.replaceAll('Billing', `of the disk ${(place += 1)}`);

        if (kind !== 'put entry') {
          await world.put(entry.file, kind === 'put' ? content : other);
        }

        if (kind !== 'put files') {
          await world.edit((rest) => [...rest, entry]);
        }

        note(`${kind}: done`);
        fileOf.set(id, entry.file);
        // the button pressed before stays in the memory of the window: it has not seen X there
        half.delete(id);
        wanted.delete(id);

        return;
      }

      case 'erase file': {
        const entry = pick(entries);

        if (!entry || !(await world.has(entry.file))) {
          return;
        }

        await world.remove(entry.file);
        wanted.delete(entry.id);

        return;
      }

      case 'erase entry': {
        const entry = pick(entries);

        if (entry) {
          await world.edit((all) => all.filter((listedEntry) => listedEntry.id !== entry.id));
        }

        return;
      }

      case 'edit': {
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
      }

      case 'save': {
        const current = now().session;

        if (current === null) {
          return;
        }

        const pressed =
          dirtyNow() === null && isLostBarShown(now(), autosave) ? current.schemaId : null;

        await saveAsked(() => current.persistence.save(), pressed);

        return;
      }

      case 'button': {
        if (now().session === null || !isLostBarShown(now(), autosave)) {
          return;
        }

        note('the button pressed');
        await saveAsked(() => session.saveLost(), openId());

        return;
      }

      case 'open': {
        const entry = pick(listed);

        if (!entry || entry.id === openId()) {
          return;
        }

        await act(
          async () => (session.select(entry.id), await settleQuestion()),
          dirtyNow(),
          null,
          entry.id,
          true,
        );

        return;
      }

      case 'create': {
        if (listed.length > 6) {
          return;
        }

        const known = new Set(fileOf.keys());

        await act(async () => {
          void session.create(`new ${at}`);
          await settleQuestion();
        }, dirtyNow());

        for (const listedEntry of await world.entries()) {
          if (!known.has(listedEntry.id)) {
            fileOf.set(listedEntry.id, listedEntry.file);
          }
        }

        return;
      }

      case 'rename': {
        const entry = pick(listed);

        if (entry) {
          await act(
            () => session.rename(entry.id, `${entry.name.slice(0, 6)}${at}`),
            null,
            null,
            entry.id,
          );
        }

        return;
      }

      case 'delete': {
        if (listed.length < 3) {
          return;
        }

        const entry = pick(listed)!;
        const ended = await (async () => {
          let ok = false;

          await act(async () => {
            ok = (await session.remove(entry.id)).ok;

            return ok;
          }, null);

          return ok;
        })();

        if (!ended) {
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
      }

      case 'refuse the record':
        return refuse('project.json');
      case 'refuse the sheet': {
        const id = openId();

        return id === null ? undefined : refuse(fileOf.get(id)!.split('/').pop()!);
      }

      case 'hinder':
        // more often than it ends: a schema has the time to come back twice
        hindered = true;

        return;
      case 'free':
        hindered = false;

        return look();
      case 'keep':
        close();

        return look();
    }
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

  for (const [i, one] of steps.entries()) {
    await step(one);
    const why = await wrong();

    if (why !== null) {
      return `step ${i} (${one.kind}): ${why}`;
    }
  }

  // nothing is in the way any more: what is unsaved is saved, one more write, every window answered
  storage.forget();
  hindered = false;

  for (let i = 0; i < 2; i += 1) {
    const current = now().session;

    if (current !== null && current.persistence.status !== 'saved') {
      await act(() => current.persistence.save(), dirtyNow());
    }
  }

  // a schema whose file is there: its rename is a write that passes
  let last: { id: string } | undefined;

  for (const listedEntry of await world.entries()) {
    if (
      listedEntry.id !== openId() &&
      !now().removed.has(listedEntry.id) &&
      (await sheet(listedEntry.file))?.id === listedEntry.id
    ) {
      last ??= listedEntry;
    }
  }

  if (
    last !== undefined &&
    !now().project.manifest.schemas.some((listedEntry) => listedEntry.id === last!.id)
  ) {
    last = undefined;
  }

  if (last === undefined) {
    note('nothing to rename');
  } else {
    await act(() => session.rename(last!.id, 'the end'), null);
  }

  look();

  for (let i = 0; window !== null || open !== null; i += 1) {
    if (i > 8) {
      return 'the windows do not end';
    }

    close();
    look();
  }

  const why = await wrong();

  if (why !== null) {
    return `the end: ${why}`;
  }

  if (now().returned.length > 0) {
    return `the end: a window is stuck: ${now().returned.join()}`;
  }

  const onDisk = (await world.entries()).map((listedEntry) => listedEntry.id);
  const list = now().project.manifest.schemas.map((listedEntry) => listedEntry.id);
  const current = openId();
  const own = current !== null && !onDisk.includes(current) ? [current] : [];

  if (last !== undefined && [...list].sort().join() !== [...onDisk, ...own].sort().join()) {
    return `the end: the list ${list.join()}, the disk ${onDisk.join()}`;
  }

  if (last !== undefined && own.length > 0 && !(await lost(own[0]!, fileOf.get(own[0]!)!))) {
    return 'the end: open, not lost, no entry';
  }

  for (const [id, x] of wanted) {
    if (last !== undefined && !onDisk.includes(id)) {
      return `the end: the edited ${id} has no entry`;
    }

    const x_ = (await sheet(fileOf.get(id)!))?.layout.nodes.n_1?.x;

    if (x_ !== x) {
      return `the end: the edit of ${id} is not on the disk: ${x_}, wanted ${x}`;
    }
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
