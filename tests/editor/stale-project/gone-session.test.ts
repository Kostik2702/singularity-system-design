// @vitest-environment node
// SSD-835, FR-10, FR-14, NFR-1 (tester): the list of the session against project.json as it lies. SSD-796 and a loss at
// once, a chance walk of two programs over one folder, and the calls to the storage while nothing is lost.
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import '../../../src/editor/core/contract-commands';
import { createProjectSession } from '../../../src/features/editor/screen/project-session';
import { runExport } from '../../../src/features/export/export-files';
import {
  KINDS,
  V,
  X,
  Y,
  Z,
  cleanup,
  contractsAt,
  dropEntry,
  idsOnDisk,
  occupy,
  take,
  world,
} from '../../storage/stale-project/gone';
import type { Kind } from '../../storage/stale-project/gone';
import { schemaOf, text } from '../../storage/stale-project/support';
import type { Seed, World } from '../../storage/stale-project/support';
import { until } from './stage';

afterEach(cleanup);

async function sit(kind: Kind = 'memory', seeds: Seed[] = [X, Y, Z]) {
  const w = await world(kind, seeds);

  for (const one of seeds) {
    const sheet = schemaOf(one.id, one.name) as unknown as { edges: object[] };
    const edges = sheet.edges.map((e) => ({ ...e, contractCount: 1 }));

    await w.put(one.file, text({ ...sheet, edges }));
  }

  const { st, project } = await w.open();
  const session = createProjectSession({
    storage: st,
    initial: project,
    getAutosave: () => false,
    onLeave: () => undefined,
  });

  session.start();
  const snap = () => session.getSnapshot();
  const idle = () => until(() => expect([snap().busy, snap().loading]).toEqual([false, false]));

  await idle();
  let place = 40;

  return {
    w,
    st,
    session,
    snap,
    list: () => snap().project.manifest.schemas.map((e) => e.id),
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
    calls: () => st.log.map((c) => `${c.op} ${c.path.slice(w.dir.length + 1)}`),
  };
}

type Seat = Awaited<ReturnType<typeof sit>>;
const placeIn = async (w: World, rel: string) =>
  (JSON.parse(await w.get(rel)) as { layout: { nodes: { n_1: { x: number } } } }).layout.nodes.n_1
    .x;

describe.each(KINDS)('SSD-796 and a loss: the entry of Y names x.json: %s', (kind) => {
  /** Y opened, then its entry put to the file of X; `there`: its own file stays. */
  const point = async (s: Seat, there: boolean) => {
    await s.w.edit((all) => all.map((e) => (e.id === Y.id ? { ...e, file: X.file } : e)));

    if (!there) {
      await s.w.remove(Y.file);
    }

    return s.w.get(X.file);
  };

  it.each([true, false])('Y is closed (y.json there: %s)', async (there) => {
    const s = await sit(kind);
    const x = await point(s, there);

    expect(await s.session.rename(Z.id, 'Новая')).toEqual({ ok: true });
    expect([...s.list()].sort()).toEqual((there ? [X.id, Y.id, Z.id] : [X.id, Z.id]).sort());
    expect(s.snap().notice).toBeNull();

    if (there) {
      await s.select(Y.id);
      expect(s.open()).toBe(Y.id);
    }

    expect(await s.w.get(X.file)).toBe(x);
    await s.w.healthy();
  });
  it.each([true, false])('Y is open without edits (y.json there: %s)', async (there) => {
    const s = await sit(kind);

    await s.select(Y.id);
    const x = await point(s, there);

    expect(await s.session.rename(Z.id, 'Новая')).toEqual({ ok: true });
    expect(s.open()).toBe(Y.id);
    expect(s.list()).toContain(Y.id);
    await s.select(X.id);
    expect(s.list().includes(Y.id)).toBe(there);
    expect(await s.w.get(X.file)).toBe(x);
    await s.w.healthy();
  });
  it.each([true, false])('Y is open with edits (y.json there: %s)', async (there) => {
    const s = await sit(kind);

    await s.select(Y.id);
    const x = await point(s, there);
    const place = await s.edit();

    expect(s.snap().session!.persistence.status).toBe('saved');
    const file = (await s.w.fileOf(Y.id))!;

    expect(file).not.toBe(X.file);
    expect(await placeIn(s.w, file)).toBe(place);
    expect(await s.w.get(X.file)).toBe(x);
    expect(s.list().filter((id) => id === Y.id)).toEqual([Y.id]);
    await s.select(X.id);
    expect([...s.list()].sort()).toEqual([X.id, Y.id, Z.id].sort());
    await s.w.healthy();
  });
});

describe('a walk of two programs: after every write the list is that of project.json', () => {
  /** How often the walks met what they are about: schemas leaving the list, a lost one that stays because it is open. */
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
    const one = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!;
    const s = await sit('memory', [X, Y, Z, V]);
    const { w, session } = s;
    const whole = new Map<string, { file: string; name: string; sheet: string }>();
    const steps: string[] = [];
    const outside = async () => {
      const entries = await w.entries();
      const entry = entries.length > 0 ? one(entries) : null;
      const kind = one(['take', 'take', 'erase', 'entry', 'damage', 'occupy', 'back']);

      steps.push(`outside ${kind} ${entry?.id ?? ''}`);

      if (kind === 'back') {
        const [id, was] = whole.size > 0 ? one([...whole]) : [null, null];

        if (id === null || (await idsOnDisk(w)).includes(id)) {
          return;
        }

        if (entries.some((e) => e.file === was!.file)) {
          return;
        }

        await w.put(was!.file, was!.sheet);
        await w.edit((all) => [{ id, file: was!.file, name: was!.name }, ...all]);

        return;
      }

      if (entry === null || !(await w.has(entry.file))) {
        return;
      }

      const seedOf: Seed = { id: entry.id, name: entry.name, file: entry.file };

      if (kind !== 'damage') {
        whole.set(entry.id, { ...entry, sheet: await w.get(entry.file) });

        if (whole.get(entry.id)!.sheet === 'not json') {
          whole.delete(entry.id);
        }
      }

      if (kind === 'take') {
        await take(w, seedOf);
      } else if (kind === 'erase') {
        await w.remove(entry.file);
      } else if (kind === 'entry') {
        await dropEntry(w, seedOf);
      } else if (kind === 'damage') {
        await w.put(entry.file, 'not json');
      } else {
        await occupy(w, seedOf, { id: `sch_q${steps.length}`, name: 'Q', file: entry.file });
      }
    };

    const inside = async (): Promise<boolean> => {
      const shown = s.list();
      const target = shown.length > 0 ? one(shown) : null;
      const kind = one(['rename', 'rename', 'create', 'remove', 'select', 'edit', 'edit']);

      steps.push(`inside ${kind} ${target ?? ''}`);

      if (kind === 'create') {
        return (await session.create(`n${steps.length}`)).ok;
      }

      if (kind === 'edit') {
        if (s.open() === null) {
          return false;
        }

        // a new schema has no node to move
        s.snap()
          .session!.store.getState()
          .dispatch({ type: 'renameSchema', name: `e${steps.length}` });
        await s.snap().session!.persistence.save();

        return s.snap().session!.persistence.status === 'saved';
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

      await s.select(target);

      return false;
    };

    for (let i = 0; i < 14; i += 1) {
      if (next() < 0.5) {
        await outside();
      }

      const listed = s.list();
      const wrote = await inside();

      await until(() => expect(s.snap().busy).toBe(false));
      const why = steps.join(' | ');
      const disk = await idsOnDisk(w);
      const open = s.open();

      if (wrote) {
        const away = open !== null && !disk.includes(open) ? [open] : [];

        met.left += listed.filter((id) => !s.list().includes(id)).length;
        met.away += away.length;
        // after a deletion the neighbour is opened, and what its opening found is taken in as well
        expect(s.list(), why).toEqual([...disk, ...away]);
      }

      // whatever happened, a schema of project.json that was listed is listed
      const kept = listed.filter((id) => disk.includes(id));

      expect(
        kept.filter((id) => !s.list().includes(id)),
        why,
      ).toEqual([]);
      expect(new Set(s.list()).size, why).toBe(s.list().length);
      expect(s.snap().project.manifest.id).toBe('prj_1');
    }
  });
});

describe('S-34 nothing is lost: the calls are those made before the ticket (taken on 176db14)', () => {
  const XC = contractsAt(X);
  const requested = (s: Seat) => ({
    storage: s.st,
    project: s.snap().project,
    schema: s.snap().session!.store.getState().schema,
    scope: 'wholeProject' as const,
    format: 'svg' as const,
    folder: `${s.w.dir}/export`,
    labels: { nodes: 'n', edges: 'e', notes: 'o', schemas: 's', fields: {} },
    renderer: { png: async () => new Uint8Array(1), svg: async () => '<svg/>' },
    readContracts: () => s.snap().session!.contracts.readForExport(),
  });
  const over = async (s: Seat) => {
    const { contracts, store } = s.snap().session!;

    await contracts.enter();
    expect(store.getState().contracts.kind).toBe('blocked');
    s.st.log = [];
    expect(await contracts.startOver()).not.toBeNull();
  };

  const ACTS: Record<string, (s: Seat) => Promise<unknown>> = {
    'edits the sheet of X': (s) => s.edit(),
    'creates W': async (s) => expect(await s.session.create('w')).toEqual({ ok: true }),
    'renames X, the open one': async (s) =>
      expect(await s.session.rename(X.id, 'n')).toEqual({ ok: true }),
    'renames Z': async (s) => expect(await s.session.rename(Z.id, 'n')).toEqual({ ok: true }),
    'deletes X, the open one': async (s) => {
      expect(await s.session.remove(X.id)).toEqual({ ok: true });
      expect(s.open()).toBe(Y.id);
    },
    'opens Z': (s) => s.select(Z.id),
    'starts over, no file': async (s) => (await s.w.remove(XC), await over(s)),
    'starts over, a damaged file': async (s) => (await s.w.put(XC, 'not json'), await over(s)),
    'exports the project': (s) => runExport(requested(s)),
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
    const s = await sit();

    s.st.log = [];
    await ACTS[label]!(s);
    const calls = s.calls().map((c) => c.replace(/\d{8}T\d{6}Z/, '<stamp>'));

    expect(calls).toEqual(REFERENCE[label]);
  });
});
