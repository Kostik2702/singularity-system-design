// @vitest-environment node
// The list of the session against project.json as it lies: a loss at once, a chance walk of two programs,
// and the calls to the storage while nothing is lost.
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import '@/editor/core/contract-commands';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { runExport } from '@/features/export/export-files';
import {
  KINDS,
  SCHEMA_V,
  SCHEMA_X,
  SCHEMA_Y,
  SCHEMA_Z,
  cleanup,
  contractsAt,
  idsOnDisk,
  occupy,
  take,
  createWorld,
} from '@tests/storage/stale-project/gone';
import type { Kind } from '@tests/storage/stale-project/gone';
import { schemaOf, toJsonText } from '@tests/storage/stale-project/support';
import type { RawEntry, Seed } from '@tests/storage/stale-project/support';
import { dropEntries } from '@tests/storage/stale-project/edits';
import { waitUntil } from '@tests/editor/stale-project/stage';
import { xOfFirstNode } from '@tests/editor/stale-project/observe';

afterEach(cleanup);

async function sit(kind: Kind = 'memory', seeds: Seed[] = [SCHEMA_X, SCHEMA_Y, SCHEMA_Z]) {
  const world = await createWorld(kind, seeds);

  for (const one of seeds) {
    const sheet = schemaOf(one.id, one.name) as unknown as { edges: object[] };
    const edges = sheet.edges.map((edge) => ({ ...edge, contractCount: 1 }));

    await world.put(one.file, toJsonText({ ...sheet, edges }));
  }

  const { storage, project } = await world.open();
  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => false,
    onLeave: () => undefined,
  });

  session.start();
  const snap = () => session.getSnapshot();
  const idle = () =>
    waitUntil(() => expect([snap().isBusy, snap().isLoading]).toEqual([false, false]));

  await idle();
  let place = 40;

  return {
    world,
    storage,
    session,
    snap,
    list: () => snap().project.manifest.schemas.map((listedEntry) => listedEntry.id),
    open: () => snap().session?.schemaId ?? null,
    error: () => {
      const notice = snap().notice;

      return notice !== null && 'error' in notice ? notice.error : null;
    },
    async select(id: string) {
      session.select(id);
      await idle();
    },
    async edit() {
      place += 8;
      expect(
        snap()
          .session!.store.getState()
          .dispatch({ type: 'moveNodes', moves: [{ id: 'n_1', x: place, y: 1 }] }),
      ).toMatchObject({ ok: true });
      await snap().session!.persistence.save();

      return place;
    },
    calls: () => storage.log.map((call) => `${call.op} ${call.path.slice(world.dir.length + 1)}`),
  };
}

type Seat = Awaited<ReturnType<typeof sit>>;

describe.each(KINDS)('and a loss: the entry of Y names x.json: %s', (kind) => {
  /** Y opened, then its entry put to the file of X; `isThere`: its own file stays. */
  const point = async (seat: Seat, isThere: boolean) => {
    await seat.world.edit((all) =>
      all.map((listedEntry) =>
        listedEntry.id === SCHEMA_Y.id ? { ...listedEntry, file: SCHEMA_X.file } : listedEntry,
      ),
    );

    if (!isThere) {
      await seat.world.remove(SCHEMA_Y.file);
    }

    return seat.world.get(SCHEMA_X.file);
  };

  it.each([true, false])('Y is closed (y.json there: %s)', async (isThere) => {
    const seat = await sit(kind);
    const textX = await point(seat, isThere);

    expect(await seat.session.rename(SCHEMA_Z.id, 'Новая')).toEqual({ ok: true });
    expect([...seat.list()].sort()).toEqual(
      (isThere ? [SCHEMA_X.id, SCHEMA_Y.id, SCHEMA_Z.id] : [SCHEMA_X.id, SCHEMA_Z.id]).sort(),
    );
    expect(seat.snap().notice).toBeNull();

    if (isThere) {
      await seat.select(SCHEMA_Y.id);
      expect(seat.open()).toBe(SCHEMA_Y.id);
    }

    expect(await seat.world.get(SCHEMA_X.file)).toBe(textX);
    await seat.world.healthy();
  });

  it.each([true, false])('Y is open without edits (y.json there: %s)', async (isThere) => {
    const seat = await sit(kind);

    await seat.select(SCHEMA_Y.id);
    const textX = await point(seat, isThere);

    expect(await seat.session.rename(SCHEMA_Z.id, 'Новая')).toEqual({ ok: true });
    expect(seat.open()).toBe(SCHEMA_Y.id);
    expect(seat.list()).toContain(SCHEMA_Y.id);
    await seat.select(SCHEMA_X.id);
    expect(seat.list().includes(SCHEMA_Y.id)).toBe(isThere);
    expect(await seat.world.get(SCHEMA_X.file)).toBe(textX);
    await seat.world.healthy();
  });

  it.each([true, false])('Y is open with edits (y.json there: %s)', async (isThere) => {
    const seat = await sit(kind);

    await seat.select(SCHEMA_Y.id);
    const textX = await point(seat, isThere);
    const place = await seat.edit();

    expect(seat.snap().session!.persistence.status).toBe('saved');
    const file = (await seat.world.fileOf(SCHEMA_Y.id))!;

    expect(file).not.toBe(SCHEMA_X.file);
    expect(await xOfFirstNode(seat.world, file)).toBe(place);
    expect(await seat.world.get(SCHEMA_X.file)).toBe(textX);
    expect(seat.list().filter((id) => id === SCHEMA_Y.id)).toEqual([SCHEMA_Y.id]);
    await seat.select(SCHEMA_X.id);
    expect([...seat.list()].sort()).toEqual([SCHEMA_X.id, SCHEMA_Y.id, SCHEMA_Z.id].sort());
    await seat.world.healthy();
  });
});

interface Walk {
  seat: Seat;
  one: <Item>(list: readonly Item[]) => Item;
  whole: Map<string, { file: string; name: string; sheet: string }>;
  steps: string[];
}

interface WalkMet extends Walk {
  /** How often the walks met what they are about. */
  met: { left: number; away: number };
}

interface Harm {
  kind: string;
  seedOf: Seed;
}

interface Step {
  listed: string[];
  hasWritten: boolean;
}

/** A schema that was taken comes back as it was, unless its id or its file is taken. */
async function bringBack({ seat, one, whole }: Walk, entries: RawEntry[]): Promise<void> {
  const { world } = seat;
  const [id, was] = whole.size > 0 ? one([...whole]) : [null, null];

  if (id === null) {
    return;
  }

  const onDisk = await idsOnDisk(world);

  if (onDisk.includes(id)) {
    return;
  }

  if (entries.some((listedEntry) => listedEntry.file === was!.file)) {
    return;
  }

  await world.put(was!.file, was!.sheet);
  await world.edit((all) => [{ id, file: was!.file, name: was!.name }, ...all]);
}

async function harm({ seat, steps }: Walk, { kind, seedOf }: Harm): Promise<void> {
  const { world } = seat;

  if (kind === 'take') {
    await take(world, seedOf);
  } else if (kind === 'erase') {
    await world.remove(seedOf.file);
  } else if (kind === 'entry') {
    await dropEntries(world, seedOf);
  } else if (kind === 'damage') {
    await world.put(seedOf.file, 'not json');
  } else {
    await occupy(world, seedOf, {
      by: { id: `sch_q${steps.length}`, name: 'Q', file: seedOf.file },
    });
  }
}

/** The other program. */
async function outsideStep(walk: Walk): Promise<void> {
  const { seat, one, whole, steps } = walk;
  const { world } = seat;
  const entries = await world.entries();
  const entry = entries.length > 0 ? one(entries) : null;
  const kind = one(['take', 'take', 'erase', 'entry', 'damage', 'occupy', 'back']);

  steps.push(`outside ${kind} ${entry?.id ?? ''}`);

  if (kind === 'back') {
    await bringBack(walk, entries);

    return;
  }

  if (entry === null) {
    return;
  }

  const isThere = await world.has(entry.file);

  if (!isThere) {
    return;
  }

  const seedOf: Seed = { id: entry.id, name: entry.name, file: entry.file };

  if (kind !== 'damage') {
    whole.set(entry.id, { ...entry, sheet: await world.get(entry.file) });

    if (whole.get(entry.id)!.sheet === 'not json') {
      whole.delete(entry.id);
    }
  }

  await harm(walk, { kind, seedOf });
}

/** The person; true when the step has written project.json. */
async function insideStep({ seat, one, steps }: Walk): Promise<boolean> {
  const { session } = seat;
  const shown = seat.list();
  const target = shown.length > 0 ? one(shown) : null;
  const kind = one(['rename', 'rename', 'create', 'remove', 'select', 'edit', 'edit']);

  steps.push(`inside ${kind} ${target ?? ''}`);

  if (kind === 'create') {
    return (await session.create(`n${steps.length}`)).ok;
  }

  if (kind === 'edit') {
    if (seat.open() === null) {
      return false;
    }

    // A new schema has no node to move
    seat
      .snap()
      .session!.store.getState()
      .dispatch({ type: 'renameSchema', name: `e${steps.length}` });
    await seat.snap().session!.persistence.save();

    return seat.snap().session!.persistence.status === 'saved';
  }

  if (target === null) {
    return false;
  }

  if (kind === 'rename') {
    return (await session.rename(target, `r${steps.length}`)).ok;
  }

  if (kind === 'remove') {
    return (await session.remove(target)).ok;
  }

  await seat.select(target);

  return false;
}

async function expectListFollows(walk: WalkMet, { listed, hasWritten }: Step): Promise<void> {
  const { seat, steps, met } = walk;
  const why = steps.join(' | ');
  const disk = await idsOnDisk(seat.world);
  const open = seat.open();

  if (hasWritten) {
    const away = open !== null && !disk.includes(open) ? [open] : [];

    met.left += listed.filter((id) => !seat.list().includes(id)).length;
    met.away += away.length;
    // After a deletion the neighbour is opened, and what its opening found is taken in as well
    expect(seat.list(), why).toEqual([...disk, ...away]);
  }

  // Whatever happened, a schema of project.json that was listed is listed
  const kept = listed.filter((id) => disk.includes(id));

  expect(
    kept.filter((id) => !seat.list().includes(id)),
    why,
  ).toEqual([]);
  expect(new Set(seat.list()).size, why).toBe(seat.list().length);
  expect(seat.snap().project.manifest.id).toBe('prj_1');
}

describe('a walk of two programs: after every write the list is that of project.json', () => {
  /**
   * How often the walks met what they are about: schemas leaving the list, a lost one that stays because it is open.
   */
  const met = { left: 0, away: 0 };

  afterAll(() => {
    expect(met.left).toBeGreaterThan(50);
    expect(met.away).toBeGreaterThan(10);
  });

  const random = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;

    return seed / 2 ** 32;
  };

  it.each(Array.from({ length: 60 }, (_, i) => i + 1))('walk %i', async (seed) => {
    const next = random(seed);
    const one = <Item>(list: readonly Item[]): Item => list[Math.floor(next() * list.length)]!;
    const seat = await sit('memory', [SCHEMA_X, SCHEMA_Y, SCHEMA_Z, SCHEMA_V]);
    const walk: WalkMet = { seat, one, whole: new Map(), steps: [], met };

    for (let i = 0; i < 14; i += 1) {
      if (next() < 0.5) {
        await outsideStep(walk);
      }

      const listed = seat.list();
      const hasWritten = await insideStep(walk);

      await waitUntil(() => expect(seat.snap().isBusy).toBe(false));
      await expectListFollows(walk, { listed, hasWritten });
    }
  });
});

describe('nothing is lost: the calls are the recorded ones', () => {
  const CONTRACTS_PATH_X = contractsAt(SCHEMA_X);
  const requested = (seat: Seat) => ({
    storage: seat.storage,
    project: seat.snap().project,
    schema: seat.snap().session!.store.getState().schema,
    scope: 'wholeProject' as const,
    format: 'svg' as const,
    folder: `${seat.world.dir}/export`,
    labels: { nodes: 'n', edges: 'e', notes: 'o', schemas: 's', fields: {} },
    renderer: { png: async () => new Uint8Array(1), svg: async () => '<svg/>' },
    readContracts: () => seat.snap().session!.contracts.readForExport(),
  });
  const over = async (seat: Seat) => {
    const { contracts, store } = seat.snap().session!;

    await contracts.enter();
    expect(store.getState().contracts.kind).toBe('blocked');
    seat.storage.log = [];
    expect(await contracts.startOver()).not.toBeNull();
  };

  const ACTS: Record<string, (seat: Seat) => Promise<unknown>> = {
    'edits the sheet of X': (seat) => seat.edit(),
    'creates W': async (seat) => expect(await seat.session.create('w')).toEqual({ ok: true }),
    'renames X, the open one': async (seat) =>
      expect(await seat.session.rename(SCHEMA_X.id, 'n')).toEqual({ ok: true }),
    'renames Z': async (seat) =>
      expect(await seat.session.rename(SCHEMA_Z.id, 'n')).toEqual({ ok: true }),
    'deletes X, the open one': async (seat) => {
      expect(await seat.session.remove(SCHEMA_X.id)).toEqual({ ok: true });
      expect(seat.open()).toBe(SCHEMA_Y.id);
    },
    'opens Z': (seat) => seat.select(SCHEMA_Z.id),
    'starts over, no file': async (seat) => {
      await seat.world.remove(CONTRACTS_PATH_X);
      await over(seat);
    },
    'starts over, a damaged file': async (seat) => {
      await seat.world.put(CONTRACTS_PATH_X, 'not json');
      await over(seat);
    },
    'exports the project': (seat) => runExport(requested(seat)),
  };
  const REFERENCE: Record<string, string[]> = {
    'edits the sheet of X': [
      'readText project.json',
      'readBytes schemas/x.json',
      'writeText schemas/x.json',
      'readText project.json',
      'writeText project.json',
    ],
    'creates W': [
      'exists project.json',
      'readText project.json',
      'mkdir schemas',
      'list schemas',
      'writeText schemas/w.json',
      'readText project.json',
      'writeText project.json',
    ],
    'renames X, the open one': [
      'readBytes schemas/x.json',
      'readText project.json',
      'writeText schemas/x.json',
      'readText project.json',
      'writeText project.json',
    ],
    'renames Z': [
      'readBytes schemas/z.json',
      'readText project.json',
      'writeText schemas/z.json',
      'readText project.json',
      'writeText project.json',
    ],
    'deletes X, the open one': [
      'readText project.json',
      'writeText project.json',
      'readBytes schemas/x.json',
      'readBytes schemas/x.contracts.json',
      'remove schemas/x.json',
      'remove schemas/x.contracts.json',
      'readText schemas/y.json',
    ],
    'opens Z': ['readText schemas/z.json'],
    'starts over, no file': [
      'readText project.json',
      'readBytes schemas/x.json',
      'readBytes schemas/x.contracts.json',
      'writeText schemas/x.contracts.json',
      'fileMark schemas/x.contracts.json',
      'readText project.json',
      'writeText project.json',
    ],
    'starts over, a damaged file': [
      'readText project.json',
      'readBytes schemas/x.json',
      'readBytes schemas/x.contracts.json',
      'list schemas',
      'writeBytes schemas/x.contracts.<stamp>.bak.json',
      'writeText schemas/x.contracts.json',
      'fileMark schemas/x.contracts.json',
      'readText project.json',
      'writeText project.json',
    ],
    'exports the project': [
      'readText schemas/y.json',
      'readText schemas/z.json',
      'mkdir export',
      'writeText export/x.svg',
      'writeText export/y.svg',
      'writeText export/z.svg',
    ],
  };

  it('has a list for every action', () =>
    expect(Object.keys(REFERENCE)).toEqual(Object.keys(ACTS)));

  it.each(Object.keys(ACTS))('%s', async (label) => {
    const seat = await sit();

    seat.storage.log = [];
    await ACTS[label]!(seat);
    const calls = seat.calls().map((call) => call.replace(/\d{8}T\d{6}Z/, '<stamp>'));

    expect(calls).toEqual(REFERENCE[label]);
  });
});
