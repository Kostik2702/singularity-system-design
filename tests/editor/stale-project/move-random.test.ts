// @vitest-environment node
// SSD-798, stage B (tester): random runs through the session. The person edits the sheet and the contracts of X, turns
// an edge, undoes, redoes, saves or waits for the autosave, creates, renames and deletes schemas, goes to Z and back,
// leaves or closes the window; before any call of the storage another program takes the entry of X out or puts it back,
// erases, replaces or returns its two files, and any call may fail. The rules are judged by the events and the disk
// alone. In the second test the user also acts in the middle of an action: edits, turns the edge, undoes, saves.
// One save may say "saved" over other contracts: that of an unedited X that is gone, when it finds the sheet of X on the
// disk (G-53, S-38 of SSD-835): what lies there stays. The model tells it by the events, not by what the window says.
// SSD-944 narrowed five rules, each only by what the events show; every case let through is counted by `note('let: …')`.
// SSD-893: every run goes once more with contracts of an edge that no sheet of X has: in the file when it is opened and in
// a part of what the other program puts there. The window never replaces such a file that it looked at without a copy.
// A failure is cut down to the shortest run. ACC_RUNS and ACC_SEED ask for more, ACC_ONLY for some runs by number.
import { afterEach, expect, it, vi } from 'vitest';
import { isLostBarShown } from '@/features/editor/screen/project-session';
import { contractsFileOf } from '@/storage/projects';
import { D, X, Z, contractsOf, schemaOf, text } from '@tests/storage/stale-project/support';
import type { RawEntry } from '@tests/storage/stale-project/support';
import { Meddler } from '@tests/storage/stale-project/meddler';
import type { Event } from '@tests/storage/stale-project/meddler';
import { XC, edited } from './stage';
import type { Stage } from './stage';
import { OF_Z, docOf, guardOf, mine } from './move';

afterEach(() => vi.useRealTimers());

function mulberry32(seed: number): () => number {
  let a = seed;

  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);

    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const KINDS = [
  'sheet',
  'field',
  'reverse',
  'undo',
  'redo',
  'save',
  'save',
  'save',
  'create',
  'rename X',
  'rename Z',
  'delete D',
  'delete X',
  'to Z and back',
  'leave',
  'close',
] as const;

type Kind = (typeof KINDS)[number];
const OUTSIDE = [
  'X goes with its files',
  'X goes with its files',
  'the entry goes',
  'the entry and S go',
  'the entry and C go',
  'the entry returns',
  'X returns whole',
  'S goes',
  'S returns',
  'C goes',
  'C returns',
  'C changes',
  'S returns, C changes',
  'the entry goes, C changes',
  'the entry goes, C is of Z',
  'the entry goes, C is of a gone schema',
  'the entry goes, C is newer',
  'Y takes the place',
] as const;

type Outside = (typeof OUTSIDE)[number];
const HANDS = ['sheet', 'field', 'reverse', 'undo', 'save'] as const;

type Hand = (typeof HANDS)[number];
interface Step {
  kind: Kind;
  between?: Outside;
  mid: { n: number; act: Outside }[];
  failures: number[];
  answer: 'save' | 'discard';
  /** What the user does right before the call number `n` of the action. */
  hands?: { n: number; act: Hand }[];
}
const draw = (rand: () => number): Step => {
  const pick = <T>(all: readonly T[]): T => all[Math.floor(rand() * all.length)]!;
  const kind = pick(KINDS);
  const many = rand();
  const mid: Step['mid'] = [];

  const countOf = () => {
    if (many < 0.5) {
      return 0;
    }

    if (many < 0.85) {
      return 1;
    }

    return 3;
  };

  const count = countOf();

  for (let i = 0; i < count; i += 1) {
    mid.push({ n: 1 + Math.floor(rand() * 16), act: pick(OUTSIDE) });
  }

  return {
    kind,
    between: rand() < 0.35 ? pick(OUTSIDE) : undefined,
    mid,
    failures: rand() < 0.25 ? [1 + Math.floor(rand() * 16)] : [],
    answer: pick(['save', 'discard'] as const),
  };
};

const drawHands = (rand: () => number): NonNullable<Step['hands']> =>
  Array.from({ length: Math.floor(rand() * 3) }, () => ({
    n: 1 + Math.floor(rand() * 16),
    act: HANDS[Math.floor(rand() * HANDS.length)]!,
  }));
/** The way to an unedited save over what lies there, too long for chance: saved, X goes, Z is renamed, a half returns. */
const drawScene = (rand: () => number): Step[] => {
  const pick = <T>(all: readonly T[]): T => all[Math.floor(rand() * all.length)]!;
  const plain = { mid: [], failures: [], answer: 'save' } as const;
  const save = (between?: Outside): Step => ({
    ...plain,
    mid: [],
    kind: 'save',
    between,
    failures: rand() < 0.5 ? [1 + Math.floor(rand() * 10)] : [],
  });
  const back = [
    'S returns, C changes',
    'S returns, C changes',
    'C changes',
    'S returns',
    'X returns whole',
  ] as const;

  return [
    { ...plain, mid: [], failures: [], kind: 'save' },
    { ...plain, mid: [], failures: [], kind: 'rename Z', between: 'X goes with its files' },
    save(pick(back)),
    save(rand() < 0.5 ? pick(back) : undefined),
  ];
};

type Counts = Record<string, number>;
const last = <T>(all: readonly T[]): T | undefined => all[all.length - 1];
const json = <T>(content: string | null | undefined): T | null => {
  try {
    return JSON.parse(content ?? '') as T;
  } catch {
    return null;
  }
};

/** The value whatever the order of its keys. */
const flat = (value: unknown): string =>
  JSON.stringify(value, (key, v: unknown) => {
    if (key === LYING) {
      return undefined;
    }

    if (typeof v !== 'object' || v === null || Array.isArray(v)) {
      return v;
    }

    return Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)));
  });
/** SSD-893: contracts of an edge that no sheet of X has; the window never shows them, so `flat` passes them over. */
const LYING = 'e_9';
const hasLying = (content: string | null | undefined): boolean =>
  (json<{ edges?: Record<string, unknown[]> }>(content)?.edges?.[LYING]?.length ?? 0) > 0;
const withLying = (content: string, mark: string): string => {
  const doc = JSON.parse(content) as { edges: Record<string, unknown[]> };

  doc.edges[LYING] = [{ id: 'c_9', form: 'http', method: 'GET', path: `/${mark}` }];

  return text(doc);
};

const entriesIn = (content: string | null) => json<{ schemas: RawEntry[] }>(content)?.schemas ?? [];

type Sheet = {
  id: string;
  edges: { from: { node: string } }[];
  layout: { nodes: { n_1: { x: number } } };
};
type Doc = { schemaId: string; edges: { e_1?: { responsibility: { from?: string } }[] } };

async function run(
  steps: readonly Step[],
  autosave: boolean,
  counts: Counts,
  lying: boolean,
): Promise<string | null> {
  const note = (key: string) => (counts[key] = (counts[key] ?? 0) + 1);

  vi.useFakeTimers();
  let st!: Meddler;
  const s: Stage = await edited({
    autosave,
    seeds: [X, Z, D],
    wrap: (tap, w) => {
      if (lying) {
        void w.get(XC).then((c) => w.put(XC, withLying(c, 'load')));
      }

      return (st = new Meddler(tap, w.dir));
    },
  });
  // `st.outside` acts past the window: with the tap under it only the calls of the window are numbered
  const { w } = s;
  const manifest = w.path('project.json');
  const ofZ = await w.get(OF_Z[1]);
  const mark = (content: string, tag: string) => (lying ? withLying(content, tag) : content);
  const first = { S: await w.get(X.file), C: mark(await w.get(XC), 'first') };
  let n = 0;
  /** Contents this window did not write: each is put once. */
  const foreign = new Set<string>();
  const put = async (file: string, content: string) => {
    foreign.add(content);
    await w.put(file, content);
  };

  const erase = async (file: string) => ((await w.has(file)) ? w.remove(file) : undefined);
  const windowFile = () =>
    s.session.getSnapshot().project.manifest.schemas.find((e) => e.id === X.id)?.file ?? X.file;
  const act = async (what: Outside): Promise<void> => {
    const all = await w.entries();
    const S = all.find((e) => e.id === X.id)?.file ?? windowFile();
    const C = contractsFileOf(S);
    const taken = all.some((e) => e.id !== X.id && e.file === S);
    const drop = () => w.edit((list) => list.filter((e) => e.id !== X.id));

    // the files of Y are its own: this program does not spoil them
    if (taken) {
      return drop();
    }

    const back = async () => {
      if (!all.some((e) => e.id === X.id)) {
        await w.edit((list) => [...list, { id: X.id, file: S, name: 'x' }]);
      }
    };

    if (what.startsWith('the entry goes') || what.startsWith('the entry and')) {
      await drop();
    }

    n += 1;

    switch (what) {
      case 'X goes with its files':
        await drop();
        await erase(S);

        return erase(C);
      case 'the entry and S go':
      case 'S goes':
        return erase(S);
      case 'the entry and C go':
      case 'C goes':
        return erase(C);
      case 'the entry returns':
        return back();
      case 'X returns whole':
        await w.put(S, first.S);
        await w.put(C, first.C);

        return back();
      case 'S returns':
        return w.put(S, first.S);
      case 'S returns, C changes':
        await w.put(S, first.S);

        return put(C, mark(mine(`theirs ${n}`), `t${n}`));
      case 'C returns':
        return w.put(C, first.C);
      case 'C changes':
      case 'the entry goes, C changes':
        return put(C, n % 2 ? mark(mine(`theirs ${n}`), `t${n}`) : mine(`theirs ${n}`));
      case 'the entry goes, C is of Z':
        return put(C, text(contractsOf(Z.id, `/z${n}`)));
      case 'the entry goes, C is of a gone schema':
        return put(C, text(contractsOf('sch_gone', `/gone${n}`)));
      case 'the entry goes, C is newer':
        return put(C, mine(`newer ${n}`, { formatVersion: 99 }));
      case 'Y takes the place':
        await drop();
        await put(S, text(schemaOf(`sch_y${n}`, 'x')));
        await put(C, text(contractsOf(`sch_y${n}`)));

        return w.edit((list) => [...list, { id: `sch_y${n}`, file: S, name: 'x' }]);
    }
  };

  /** The other program put another x.json there, and the window has not saved its sheet over it since. */
  let theirSheet = false;
  /** The events of the renames of X: a refused one leaves its file written and is told by a notice, not by the status. */
  const renames = new Set<Event>();
  let title = 0;
  /** "Don't save" was answered while the contracts were unsaved: X may stay on the disk without them (FR-5, SSD-801). */
  let gaveUp: boolean;
  /** The sheets that the disk may get with autosave off: those it had, and those the user asked to save. */
  const asked = new Set<string>();
  const sheetOf = (of: Sheet) => `${of.edges[0]!.from.node} ${of.layout.nodes.n_1.x}`;
  const inWindow = () => sheetOf(s.editor().schema as unknown as Sheet);

  asked.add(inWindow()).add(sheetOf(json<Sheet>(first.S)!));
  /**
   * A save asked for while X was gone and nothing of it was edited (the bar stood): the event it began with and the
   * revisions. It goes on, refused or not, until something is edited or a save has passed.
   */
  let bare: { from: number; schema: number; contracts: number } | null = null;
  let left: { there: string; doc: string } | null = null;
  /** The clock at the start of every step. */
  const starts: number[] = [];
  const saveAsked = () => {
    const {
      hasUnsavedSchema: schemaDirty,
      hasUnsavedContracts: contractsDirty,
      schemaRev,
      contractsRev,
    } = s.editor();
    const idle = s.open().persistence.underWay() === null;

    if (
      idle &&
      !schemaDirty &&
      !contractsDirty &&
      isLostBarShown(s.session.getSnapshot(), autosave)
    ) {
      bare = { from: st.events.length, schema: schemaRev, contracts: contractsRev };
    }

    return s.save();
  };

  /** Nothing is edited since that save was asked for. */
  const unedited = () =>
    bare?.schema === s.editor().schemaRev && bare.contracts === s.editor().contractsRev;
  /** A save wrote the sheet; a rename only puts the name into the one that lies there. */
  const wroteSheet = (S: string) => (e: Event) =>
    e.who === 'window' && e.path === S && e.op === 'writeText' && !e.failed && !renames.has(e);
  /** The last pass of that save has found the sheet of X on the disk; what it wrote there after is an edit made since. */
  const foundSheet = (S: string, still = unedited()): boolean => {
    const wrote = wroteSheet(S);

    if (bare === null) {
      return false;
    }

    const own = st.events.slice(bare.from).filter((e) => e.who === 'window');

    return own.some((e, i) => {
      if (e.path !== S || !e.op.startsWith('read') || json<Sheet>(e.after)?.id !== X.id) {
        return false;
      }

      // a sheet written by this very save counts as found only by the pass that comes after a refusal of project.json
      const mineAt = own.slice(0, i).findLastIndex(wrote);

      if (mineAt !== -1 && !own.slice(mineAt, i).some((x) => x.path === manifest && x.failed)) {
        // unless another program has replaced it since
        const replaced = st.events.some(
          (x) => x.who === 'outside' && x.path === S && x.at > own[mineAt]!.at && x.at < e.at,
        );

        if (!replaced) {
          return false;
        }

        note('let: the sheet of this save was replaced before it was read');
      }

      return !still || !own.slice(i).some(wrote);
    });
  };

  /**
   * When a save began (the status says it) and whether the sheet was edited by then. With the autosave off a silent pass
   * that brings the lost X back takes an edit made inside it along (G-7 of SSD-944); one that begins over an edited
   * sheet must not.
   */
  const passes: { at: number; dirty: boolean }[] = [];
  let followed: unknown = null;
  const follow = () => {
    const { persistence, store } = s.open();

    if (followed === persistence) {
      return;
    }

    followed = persistence;
    persistence.subscribe(() => {
      if (persistence.status === 'saving') {
        passes.push({ at: st.now(), dirty: store.getState().hasUnsavedSchema });
      }
    });
  };

  const bringsBack = (e: Event) => {
    const pass = passes.findLast((x) => x.at < e.at);

    if (pass === undefined || pass.dirty) {
      return false;
    }

    const looks = st.events.filter(
      (x) => x.who === 'window' && x.at > pass.at && x.at < e.at && !x.failed,
    );

    return looks.some(
      (x) =>
        (x.path === manifest && x.op === 'readText' && !hasX(x.after)) ||
        (x.path === e.path && x.op.startsWith('read') && x.after === null),
    );
  };

  /** The user in the middle of an action; `saves` while one that asks for a save runs. */
  let saves = false;
  const hand = (what: Hand) => {
    if (s.session.getSnapshot().session === null || s.open().schemaId !== X.id) {
      return;
    }

    note(`meanwhile: ${what}`);

    if (what === 'sheet') {
      s.move((title += 1) + 500);
    }

    if (what === 'field' && docOf(s) !== null) {
      s.retitle(`t${(title += 1)}`);
    }

    if (what === 'reverse' && docOf(s) !== null) {
      s.reverse();
    }

    if (what === 'undo') {
      s.editor().undo();
    }

    if (what !== 'save') {
      return;
    }

    saves = true;
    void saveAsked();
  };

  const changes = (path: string): Event | undefined =>
    st.events.findLast(
      (e) =>
        e.path === path && (e.who === 'outside' || (/^(write|remove)/.test(e.op) && !e.failed)),
    );
  const hasX = (content: string | null) => entriesIn(content).some((x) => x.id === X.id);
  /**
   * SSD-934: the screen of X was left by "Don't save" while another program had taken its entry out of project.json.
   * What was written before is of a save that was given up: "saved" over X opened again promises no entry, until this
   * window writes X anew or has put the entry back. The sheet on the disk is still judged.
   */
  let givenUpAt = 0;
  let lacked: boolean;
  /** The window read project.json without X, and put X there; what went after that reading is not seen (Р-23). */
  const returns = () =>
    st.events.filter((e, i) => {
      if (e.who !== 'window' || e.path !== manifest || e.op !== 'writeText' || e.failed) {
        return false;
      }

      const read = st.events
        .slice(0, i)
        .findLast(
          (x) => x.who === 'window' && x.path === manifest && x.op === 'readText' && !x.failed,
        );

      return !hasX(read?.after ?? null) && hasX(e.after);
    });
  const wait = async (promise: Promise<unknown>, ms = 30_000): Promise<boolean> => {
    let done = false;

    promise.then(
      () => (done = true),
      () => (done = true),
    );

    for (let spent = 0; !done && spent < ms; spent += 5) {
      await vi.advanceTimersByTimeAsync(5);
    }

    return done;
  };

  const rest = async () => {
    await vi.advanceTimersByTimeAsync(autosave ? 1200 : 5);

    if (s.session.getSnapshot().session !== null) {
      await wait(Promise.resolve(s.open().persistence.underWay()));
    }
  };

  /**
   * SSD-893: a file of X with contracts of an edge that no sheet has is not written over until its copy lies beside it.
   * Let through: another program put the file there after the last look of the window at it (Р-23).
   */
  let judged = 0;
  const judgeLying = async (): Promise<string | null> => {
    const beside = await st.files();
    const since = st.events.slice(judged);

    judged = st.events.length;

    for (const e of since) {
      if (e.who !== 'window' || e.op !== 'writeText' || e.failed) {
        continue;
      }

      if (!e.path.endsWith('.contracts.json') || !hasLying(e.before) || hasLying(e.after)) {
        continue;
      }

      if (json<Doc>(e.before)?.schemaId !== X.id) {
        continue;
      }

      if ([...beside].some(([p, c]) => p.endsWith('.bak.json') && c === e.before)) {
        note('a lying edge, copied');
        continue;
      }

      const look = st.events.findLast(
        (x) =>
          x.who === 'window' &&
          x.path === e.path &&
          x.op.startsWith('read') &&
          !x.failed &&
          x.at < e.at,
      );

      if (look?.after === e.before) {
        return `the contracts of an edge the sheet lacks are lost, seen by ${look.op}`;
      }

      note(UNSEEN);
    }

    return null;
  };

  /** What one action did to files that are not its own, and how much it did. */
  const judgeEvents = async (
    from: number,
    settled: boolean,
    kind?: Kind,
  ): Promise<string | null> => {
    const lost = await judgeLying();

    if (lost !== null) {
      return lost;
    }

    const events = st.events.slice(from);
    const own = events.filter((e) => e.who === 'window');

    if (own.length > 160) {
      return `${own.length} calls`;
    }

    const files = await st.files();

    for (const [i, e] of events.entries()) {
      if (e.who !== 'window' || e.failed || !/^(write|remove)/.test(e.op)) {
        continue;
      }

      const sheetNow = json<Sheet>(e.after);

      if (e.op === 'writeText' && sheetNow?.id === X.id && sheetNow.layout !== undefined) {
        if (!autosave && !saves && kind !== 'rename X' && !asked.has(sheetOf(sheetNow))) {
          if (!bringsBack(e)) {
            return 'an unsaved sheet was written unasked';
          }

          note('let: the sheet was edited inside the pass that brings X back');
        }

        asked.add(sheetOf(sheetNow));
      }

      if (e.path === manifest) {
        const now = entriesIn(e.after).find((x) => x.id === X.id);

        if (now === undefined || !returns().includes(e)) {
          continue;
        }

        // rule (e): X does not come to project.json without its file; what went after the last look is not seen
        const S = w.path(now.file);
        const upto = st.events.slice(0, from + i);
        const there = upto.findLast((x) => x.path === S);
        const sheet = there === undefined ? first.S : there.after;

        // a file that cannot be read is taken for one that is there (FR-8 of SSD-789)
        if (sheet === null && there?.who === 'window' && !there.failed) {
          return 'X is in project.json without x.json';
        }

        note('X came back');
        continue;
      }

      if (e.path === w.path(OF_Z[1])) {
        return 'the contracts of Z were written';
      }

      if (e.before === null || e.before === e.after || !foreign.has(e.before)) {
        continue;
      }

      if (e.path.endsWith('.bak.json')) {
        return 'a copy was changed';
      }

      const isC = e.path.endsWith('.contracts.json');
      const owner = isC ? json<Doc>(e.before)?.schemaId : json<Sheet>(e.before)?.id;
      const newer = json<{ formatVersion: number }>(e.before)?.formatVersion === 99;

      // the user deleted X here: its files go, and so does one of no schema that the deletion knows (rule 5 of SSD-777)
      if (kind === 'delete X' && e.op === 'remove') {
        continue;
      }

      const put = st.events.findLast(
        (x) => x.path === e.path && x.who === 'outside' && x.at < e.at,
      )!;
      // a write decides by what its own pass has read, and a pass begins with project.json
      const pass =
        st.events.findLast((x) => x.path === manifest && x.op === 'readText' && x.at < e.at)?.at ??
        0;
      const looks = st.events.filter(
        (x) =>
          x.who === 'window' &&
          x.path === e.path &&
          x.op.startsWith('read') &&
          !x.failed &&
          x.at > pass &&
          x.at < e.at,
      );
      const looked = looks.some((x) => x.at > put.at);

      // nobody edited the contracts here, so the file is read before it is written (G-28)
      if (!looked) {
        if (settled && isC && looks.length === 0) {
          return 'contracts nobody changed were written unseen';
        }

        // put there after the look, or edited contracts over a file that came before the first save: both in Р-23
        note('limit: not seen');
        continue;
      }

      if (owner === Z.id || newer) {
        return `${newer ? 'a newer file' : 'the file of Z'} was changed`;
      }

      if (owner === X.id && !settled) {
        // the edited contracts of X replace the ones of X
        continue;
      }

      // the same document in other bytes: nothing of it is lost
      const after = json<object>(e.after);

      if (isC && after !== null && flat(after) === flat(json(e.before))) {
        note('let: the same contracts in other bytes');
        continue;
      }

      if (![...files].some(([p, c]) => p.endsWith('.bak.json') && c === e.before)) {
        return `${e.path} of ${owner} is lost`;
      }

      note('copied');
    }

    const copies = [...files].filter(([p]) => p.endsWith('.bak.json')).map(([, c]) => c);
    const theirs = copies.filter((c) => foreign.has(c));

    if (new Set(theirs).size !== theirs.length) {
      // SSD-946, G-8: a second copy is let through only when the last thing the window did before writing it, the listing
      // of the folder aside, was a refused read of an earlier copy of the same bytes: it could not know them
      const made = st.events.filter(
        (e) =>
          e.who === 'window' &&
          e.op === 'writeBytes' &&
          !e.failed &&
          e.path.endsWith('.bak.json') &&
          foreign.has(e.after!) &&
          files.has(e.path),
      );

      if (made.length !== theirs.length) {
        return 'two copies of the same bytes';
      }

      for (const [i, e] of made.entries()) {
        const twins = made.slice(0, i).filter((x) => x.after === e.after);

        if (twins.length === 0) {
          continue;
        }

        const prior = st.events.findLast(
          (x) => x.who === 'window' && x.op !== 'list' && x.at < e.at,
        );
        const unread = prior?.op === 'readBytes' && prior.failed;

        if (!unread || !twins.some((x) => x.path === prior.path)) {
          return 'two copies of the same bytes';
        }

        note('let: the earlier copy could not be read');
      }
    }

    if ((await w.get(OF_Z[1])) !== ofZ) {
      return 'the contracts of Z changed';
    }

    return null;
  };

  /** Rule (a): the window says "saved". */
  const judgeSaved = async (doc: ReturnType<typeof docOf>): Promise<string | null> => {
    const outside = st.events.findLast((e) => e.who === 'outside')?.at ?? 0;
    const entry = (await w.entries()).find((e) => e.id === X.id);

    if (entry === undefined) {
      // the record went after that save: what lay beside the sheet and stayed is remembered all the same
      const [S, C] = [w.path(windowFile()), w.path(contractsFileOf(windowFile()))];
      const lies = (await st.files()).get(C);
      const same = bare !== null && bare.contracts === s.editor().contractsRev;

      if (doc !== null && same && json<Doc>(lies)?.schemaId === X.id && foundSheet(S)) {
        if (changes(C)?.who === 'outside' && flat(json(lies)) !== flat(doc)) {
          note('let: what lay there stays, the record is gone since');
          left = { there: lies!, doc: flat(doc) };
        }
      }

      const ofX = st.events.findLast(
        (e) =>
          e.who === 'window' &&
          e.op === 'writeText' &&
          !e.failed &&
          !(renames.has(e) && !e.path.endsWith('.contracts.json')) &&
          e.path !== manifest &&
          [json<Sheet>(e.after)?.id, json<Doc>(e.after)?.schemaId].includes(X.id),
      );

      if (ofX === undefined || ofX.at < outside) {
        return null;
      }

      const back = st.events.some(
        (e) =>
          e.at > givenUpAt &&
          e.who === 'window' &&
          e.path === manifest &&
          e.op === 'writeText' &&
          !e.failed &&
          hasX(e.after),
      );

      if (ofX.at > givenUpAt || back) {
        return 'saved, X is not in the project';
      }

      const there = json<Sheet>(await w.get(windowFile()).catch(() => null));

      if (there?.id !== X.id || sheetOf(there) !== inWindow()) {
        return 'saved, X was given up, and the sheet on the disk is not of the window';
      }

      note('saved, X was given up');

      return null;
    }

    const [S, C] = [w.path(entry.file), w.path(contractsFileOf(entry.file))];
    const back = last(returns())?.at ?? 0;
    const files = await st.files();
    const sheet = json<Sheet>(files.get(S));
    // put there between the last look at the file and the write of project.json, or that look failed: the gap is not
    // closed (Р-23)
    const unseen = (path: string) => {
      const look = st.events.findLast((e) => e.path === path && e.op !== 'exists' && e.at < back);

      return look !== undefined && (look.who === 'outside' || look.failed);
    };

    if (back > outside && sheet?.id !== X.id && !unseen(S)) {
      return 'saved, X came back without its schema';
    }

    const { schema } = s.editor();

    if (!theirSheet && changes(S)?.who === 'window') {
      if (
        sheet?.edges[0]!.from.node !== schema.edges[0]!.from.node ||
        sheet?.layout.nodes.n_1.x !== schema.layout.nodes.n_1!.x
      ) {
        return 'saved, the sheet on the disk is another';
      }
    }

    const put = changes(C);

    // as that save left it, until the contracts are edited or written
    if (
      doc !== null &&
      put?.who === 'outside' &&
      left !== null &&
      left.there === files.get(C) &&
      left.doc === flat(doc)
    ) {
      return null;
    }

    if (doc !== null && bare !== null && put?.who === 'outside') {
      const there = files.get(C);

      if (json<Doc>(there)?.schemaId === X.id) {
        if (bare.contracts === s.editor().contractsRev && foundSheet(S)) {
          if (flat(json(there)) === flat(doc)) {
            return null;
          }

          note('saved, what lay there stays');
          left = { there: there!, doc: flat(doc) };

          return null;
        }

        // the sheet is of this save, and these contracts lay there when it began (G-56)
        const lay = st.events.indexOf(put) < bare.from;
        const wrote = st.events.slice(bare.from).some(wroteSheet(S));

        if (unedited() && lay && wrote && flat(json(there)) !== flat(doc)) {
          return 'saved, other contracts lie beside the sheet of this save';
        }
      }
    }

    if (doc !== null && (changes(C)?.who === 'window' || (back > outside && !unseen(C)))) {
      const blind = st.events.some((e) => e.failed && e.path === C && e.at > outside);

      if (flat(json(files.get(C))) !== flat(doc) && !blind) {
        return 'saved, the contracts on the disk are others';
      }

      note(back > outside ? 'saved, X came back' : 'saved');
    }

    // SSD-931: with X in the project "saved" means that the contracts of the window lie beside it. Another file there is
    // of a program that put it after all this window did with that file and after the record of X came back, or right
    // after the window wrote it in the same action (the gap before the write of project.json, Р-23)
    if (doc !== null && flat(json(files.get(C))) !== flat(doc)) {
      const ours = st.events.filter((e) => e.who === 'window' && e.path === C && !e.failed);
      const wrote = ours.findLast((e) => e.op === 'writeText')?.at ?? 0;
      const raced =
        put?.who === 'outside' &&
        put.at > wrote &&
        wrote > 0 &&
        !starts.some((at) => at >= wrote && at < put.at);

      if (!raced && (put?.at ?? 0) < Math.max(back, last(ours)?.at ?? 0)) {
        // SSD-976: the write was refused, for the contracts of another schema or of a newer format lay there, and "Undo"
        // brought the window back to what it had written; it says "saved" and has written no contracts since
        const look = json<Doc & { formatVersion: number }>(
          ours.findLast((e) => e.op === 'readBytes' && e.at > wrote)?.after,
        );
        const refused = look?.schemaId === Z.id || look?.formatVersion === 99;
        const written = ours.findLast((e) => e.op === 'writeText')?.after;

        if (!refused || flat(json(written)) !== flat(doc)) {
          return 'saved, the contracts of the window are not beside X';
        }

        note(REFUSED);
      }
    } else if (doc !== null) {
      note('saved, the contracts lie beside X');
    }

    return null;
  };

  /**
   * The pair this window loaded was a half already: another program turned one of the files. Both ends of it change sides
   * together all the same, so a half of a reversal of this window is what looks like a whole pair.
   */
  let halfLoaded = false;
  const isHalf = (sheet: Sheet, doc: Doc) =>
    (sheet.edges[0]!.from.node !== 'n_1') !== (doc.edges.e_1?.[0]?.responsibility.from !== 'A');
  /** Rule (b): after "Don't save" the disk has no half of a reversal that this window wrote. */
  const judgeLeft = async (): Promise<string | null> => {
    const file = windowFile();
    const [S, C] = [w.path(file), w.path(contractsFileOf(file))];

    if (theirSheet || changes(S)?.who === 'outside' || changes(C)?.who === 'outside') {
      return null;
    }

    const files = await st.files();
    const [sheet, doc] = [json<Sheet>(files.get(S)), json<Doc>(files.get(C))];

    if (sheet === null || doc === null) {
      return null;
    }

    if (halfLoaded && isHalf(sheet, doc)) {
      note('let: the pair was a half when it was loaded');

      return null;
    }

    note('left with a whole pair');

    return isHalf(sheet, doc) === halfLoaded
      ? null
      : 'left, and a half of the reversal is on the disk';
  };

  const answered = async (step: Step, out: () => boolean): Promise<'out' | 'stays' | string> => {
    for (let i = 0; i < 4; i += 1) {
      await wait(new Promise<void>((resolve) => setTimeout(resolve, 20)));
      const busy = () => s.session.getSnapshot().isBusy;

      for (let k = 0; k < 2000 && !out() && s.question() === null && busy(); k += 1) {
        await vi.advanceTimersByTimeAsync(5);
      }

      if (out()) {
        return 'out';
      }

      const question = s.question();

      // refused with a notice: a save or a load failed
      if (question === null) {
        return busy() ? 'the way out hangs' : 'stays';
      }

      const closed = question.hasHalfSavedLink === true;

      if (closed) {
        note('"Don’t save" is closed');
      }

      if (i > 0 || (closed && step.answer === 'discard')) {
        s.session.answerLeave('cancel');
        await vi.advanceTimersByTimeAsync(20);

        return 'stays';
      }

      if (step.answer === 'discard' && !s.open().persistence.hasSettledContracts()) {
        gaveUp = true;
      }

      if (step.answer === 'discard') {
        // who took the entry out last: a window that drops it itself is not forgiven
        const taken = st.events.findLast(
          (e) => e.path === manifest && hasX(e.before) && !hasX(e.after),
        );

        lacked = taken?.who === 'outside' && !(await w.entries()).some((e) => e.id === X.id);
      }

      if (step.answer === 'save') {
        saves = true;
      }

      s.session.answerLeave(step.answer);
    }

    return 'stays';
  };

  for (const [i, step] of steps.entries()) {
    const label = `step ${i} (${step.kind})`;

    st.arm([], []);
    follow();
    starts.push(st.now());

    if (step.between !== undefined) {
      await st.outside(() => act(step.between!));
    }

    const from = st.events.length;
    const doc = docOf(s);
    // nothing of the contracts is unsaved, and this action does not edit them
    const hands = step.hands ?? [];
    const settled =
      s.open().persistence.hasSettledContracts() &&
      !['field', 'reverse', 'undo', 'redo'].includes(step.kind) &&
      hands.every(({ act: what }) => what === 'sheet' || what === 'save');

    gaveUp = false;
    lacked = false;
    saves = step.kind === 'save' || (step.kind === 'close' && step.answer === 'save');

    if (!s.editor().hasUnsavedSchema) {
      asked.add(inWindow());
    }

    const session = s.open();
    const pressed = bare !== null && unedited();

    st.arm(
      [
        ...step.mid.map(({ n: at, act: what }) => [at, () => act(what)] as const),
        ...hands.map(({ n: at, act: what }) => [at, async () => hand(what)] as const),
      ] as never,
      step.failures,
    );
    let ended = false;
    let gone = false;

    switch (step.kind) {
      case 'sheet':
        s.move(100 + i);
        break;
      case 'field':
        s.retitle(`t${(title += 1)}`);
        break;
      case 'reverse':
        s.reverse();
        break;
      case 'undo':
        s.editor().undo();
        break;
      case 'redo':
        s.editor().redo();
        break;
      case 'save':
        if (!(await wait(saveAsked()))) {
          return `${label}: the save does not end`;
        }

        break;
      case 'rename X':
      case 'rename Z':
        if (!(await wait(s.session.rename(step.kind === 'rename X' ? X.id : Z.id, `n${i}`)))) {
          return `${label}: does not end`;
        }

        break;
      case 'delete D':
        if (!(await wait(s.session.remove(D.id)))) {
          return `${label}: does not end`;
        }

        break;
      case 'delete X': {
        if (!(await wait(s.session.remove(X.id)))) {
          return `${label}: does not end`;
        }

        gone = s.open() !== session;
        break;
      }

      case 'create': {
        let made = false;
        const making = s.session.create(`n${i}`).then(() => (made = true));
        const how = await answered(step, () => made);

        await wait(making);

        if (!['out', 'stays'].includes(how)) {
          return `${label}: ${how}`;
        }

        if (s.open() !== session) {
          ended = true;
          note('created, and it opened');
          // K-8: X is not on the screen any more, so what came back with this action has its contracts
          const entry = (await w.entries()).find((e) => e.id === X.id);
          const at = last(returns())?.at ?? 0;
          const outside = st.events.findLast((e) => e.who === 'outside')?.at ?? 0;

          if (gaveUp) {
            note('created, the contracts were given up');
          } else if (
            entry &&
            settled &&
            doc &&
            at > outside &&
            at >= (st.events[from]?.at ?? Infinity)
          ) {
            const there = json(await w.get(contractsFileOf(entry.file)).catch(() => null));
            const S = w.path(entry.file);
            // refused before, that save goes on here: over the sheet of X what lies there stays
            const stays =
              pressed &&
              changes(w.path(contractsFileOf(entry.file)))?.who === 'outside' &&
              foundSheet(S, true);
            // changed right at the write of project.json that brings X back: no call of the window lies between (Р-23)
            const C = w.path(contractsFileOf(entry.file));
            const calls = st.events.filter((e) => e.who === 'window' && e.at < at);
            const seen = last(calls)?.at ?? 0;
            const raced = st.events.some(
              (e) => e.who === 'outside' && e.path === C && e.at > seen && e.at < at,
            );

            if (stays) {
              note('created, what lay there stays');
            } else if (flat(there) !== flat(doc)) {
              if (!raced) {
                return `${label}: X came back without its contracts, and is closed`;
              }

              note('let: the contracts were changed right at the write of project.json');
            } else {
              note('created, X came back whole');
            }
          }
        }

        break;
      }

      case 'to Z and back': {
        s.session.select(Z.id);
        const how = await answered(step, () => s.open().schemaId === Z.id);

        if (!['out', 'stays'].includes(how)) {
          return `${label}: ${how}`;
        }

        if (how === 'stays') {
          break;
        }

        if (lacked) {
          givenUpAt = st.now();
        }

        if (step.answer === 'discard') {
          const half = await judgeLeft();

          if (half !== null) {
            return `${label}: ${half}`;
          }
        }

        await rest();
        st.arm([], []);
        s.session.select(X.id);
        await vi.advanceTimersByTimeAsync(50);

        if (s.open().schemaId !== X.id) {
          return judgeEvents(from, settled, step.kind);
        }

        await s.open().contracts.enter();

        if (docOf(s) === null) {
          return judgeEvents(from, settled, step.kind);
        }

        // the window has now what the disk had
        theirSheet = true;
        halfLoaded = isHalf(s.editor().schema as unknown as Sheet, docOf(s) as unknown as Doc);
        break;
      }

      case 'leave': {
        s.session.leave();
        const how = await answered(step, () => s.onLeave.mock.calls.length > 0);

        if (!['out', 'stays'].includes(how)) {
          return `${label}: ${how}`;
        }

        ended = how === 'out';
        break;
      }

      case 'close': {
        const { guard, close } = guardOf(s, autosave);
        const closing = close();
        let done = false;
        let asked = 0;

        void closing.done.then(() => (done = true));

        for (let k = 0; k < 2000 && !done; k += 1) {
          await vi.advanceTimersByTimeAsync(5);
          const state = guard.getState();

          if (!state.open || state.isBusy) {
            continue;
          }

          const closed = state.hasHalfSavedLink === true;

          asked += 1;
          guard.answer(asked > 1 || (closed && step.answer === 'discard') ? 'cancel' : step.answer);
        }

        if (!done) {
          return `${label}: the window does not close`;
        }

        ended = !closing.stopped();
        break;
      }
    }

    if (gone) {
      const outside = st.events.slice(from).some((e) => e.who === 'outside');

      if (!outside && (await w.fileOf(X.id)) !== undefined) {
        return `${label}: X is in the project`;
      }

      await vi.advanceTimersByTimeAsync(2500);

      if (!outside && (await w.fileOf(X.id)) !== undefined) {
        return `${label}: X came back`;
      }

      note('X removed here');

      return judgeEvents(from, settled, step.kind);
    }

    if (!ended) {
      await rest();
    }

    if (step.kind === 'rename X') {
      for (const e of st.events.slice(from)) {
        renames.add(e);
      }
    }

    const file = w.path(windowFile());

    for (const e of st.events.slice(from)) {
      if (e.path !== file) {
        continue;
      }

      if (e.who === 'outside') {
        theirSheet = true;
      } else if (e.op === 'writeText' && !e.failed && step.kind !== 'rename X') {
        theirSheet = false;
      }
    }

    if (
      step.between !== undefined &&
      last(st.events.slice(0, from).filter((e) => e.path === file))?.who === 'outside'
    ) {
      const over = st.events
        .slice(from)
        .some((e) => e.path === file && e.who === 'window' && e.op === 'writeText' && !e.failed);

      if (!over || step.kind === 'rename X') {
        theirSheet = true;
      }
    }

    const wrong = await judgeEvents(from, settled, step.kind);

    if (wrong !== null) {
      return `${label}: ${wrong}`;
    }

    if (ended) {
      if (step.answer !== 'discard' || step.kind === 'create') {
        return null;
      }

      const half = await judgeLeft();

      return half === null ? null : `${label}: ${half}`;
    }

    note(s.status());
    const { hasUnsavedContracts: contractsDirty } = s.editor();

    if (docOf(s) !== null && !contractsDirty && !s.open().persistence.hasSettledContracts()) {
      note('unedited contracts wait');
    }

    if (s.status() === 'saved') {
      const why = await judgeSaved(docOf(s));

      bare = null;

      if (why !== null) {
        return `${label}: ${why}`;
      }
    } else if (s.status() === 'saving') {
      return `${label}: still saving`;
    }
  }

  // nobody is in the way any more: one save, and everything is there
  st.arm([], []);
  // the entry of X over the file of Y: Y came right before the write of project.json (Р-23)
  const S = (await w.entries()).find((e) => e.id === X.id)?.file;

  if (S !== undefined && json<Sheet>(await w.get(S).catch(() => null))?.id !== X.id) {
    await st.outside(() => erase(S));
  }

  const C = contractsFileOf(windowFile());

  if (await w.has(C)) {
    const there = await w.get(C);
    const doc = json<Doc & { formatVersion: number }>(there);

    if (doc?.schemaId === Z.id || doc?.formatVersion === 99) {
      await st.outside(() => w.remove(C));
    }
  }

  s.retitle('last');
  s.move(7777);

  if (!(await wait(s.save()))) {
    return 'the end: the save does not end';
  }

  if (s.status() !== 'saved') {
    return `the end: ${s.status()}, ${s.error()?.code}`;
  }

  theirSheet = false;
  const entry = (await w.entries()).find((e) => e.id === X.id);

  if (entry === undefined) {
    return 'the end: X is not in the project';
  }

  const sheet = json<Sheet>(await w.get(entry.file).catch(() => null));

  if (sheet?.id !== X.id || sheet.layout.nodes.n_1.x !== 7777) {
    return 'the end: no sheet';
  }

  if (sheet.edges[0]!.from.node !== s.editor().schema.edges[0]!.from.node) {
    return 'the end: the edge';
  }

  const doc = json(await w.get(contractsFileOf(entry.file)).catch(() => null));

  if (flat(doc) !== flat(docOf(s))) {
    return 'the end: no contracts';
  }

  note('to the end');

  return null;
}

/** The same failure with as few steps and as little done to them as can be. */
async function shorten(steps: Step[], autosave: boolean, lying: boolean) {
  let best = steps;
  let why = (await run(best, autosave, {}, lying))!;

  for (let changed = true; changed;) {
    changed = false;
    const tries: Step[][] = best.flatMap((step, i) => [
      best.filter((_, k) => k !== i),
      ...step.mid.map((_, m) => best.with(i, { ...step, mid: step.mid.filter((_, k) => k !== m) })),
      ...(step.hands ?? []).map((_, m) =>
        best.with(i, { ...step, hands: step.hands!.filter((_h, k) => k !== m) }),
      ),
      ...(step.failures.length ? [best.with(i, { ...step, failures: [] })] : []),
      ...(step.between ? [best.with(i, { ...step, between: undefined })] : []),
    ]);

    for (const shorter of tries) {
      const again = await run(shorter, autosave, {}, lying);

      if (again === null) {
        continue;
      }

      [best, why, changed] = [shorter, again, true];
      break;
    }
  }

  return `${why}\nautosave ${autosave}\n${JSON.stringify(best)}`;
}

const RUNS = Number(process.env.ACC_RUNS ?? 400);
const SEED = Number(process.env.ACC_SEED ?? 798);
/** More runs, each with `drawScene` in it; the ones before them are what they were. */
const SCENES = Math.ceil(RUNS / 4);
const ONLY = process.env.ACC_ONLY?.split(',').map(Number);
/** What the runs are for, and how often 400 of them reach it at the least; the rare ones once, however many runs. */
const REACHED: readonly (readonly [string, number, 'rare'?])[] = [
  ['X came back', 100],
  ['saved, X came back', 60],
  ['copied', 5],
  ['error', 60],
  ['left with a whole pair', 5],
  ['created, X came back whole', 3],
  ['X removed here', 20],
  ['to the end', 20],
  ['saved, what lay there stays', 5],
  ['saved, the contracts lie beside X', 200],
  ['unedited contracts wait', 1, 'rare'],
];
/** With contracts of an edge that no sheet has, on top of those above. */
const REACHED_LYING: typeof REACHED = [['a lying edge, copied', 400]];
/** SSD-976: "saved" over the file that a write was refused for, at the most in 400 runs. */
const REFUSED = 'let: "Undo" after a refused write says "saved"';
const REFUSED_AT_MOST = 2;
/** SSD-973: the file with that edge came after the last read of an entry or of a write, so the window never saw it. */
const UNSEEN = 'limit: a lying edge, not seen';
const UNSEEN_AT_MOST = 16;

it.each([
  [false, false],
  [true, false],
  [false, true],
  [true, true],
])(
  `${RUNS} random runs keep every rule, the user acts meanwhile: %s, contracts of an edge the sheet lacks: %s`,
  async (meanwhile, lying) => {
    const rand = mulberry32(SEED);
    const randHands = mulberry32(SEED + 1);
    const randScenes = mulberry32(SEED + 2);
    const counts: Counts = {};
    const failed: string[] = [];

    for (let i = 0; i < RUNS + SCENES && failed.length < (process.env.ACC_ALL ? 40 : 1); i += 1) {
      const steps = Array.from({ length: 9 }, () => draw(rand));
      const autosave = rand() < 0.4;

      if (meanwhile) {
        for (const step of steps) {
          step.hands = drawHands(randHands);
        }
      }

      if (i >= RUNS)
      // near the start: a run may end with any way out
      {
        steps.splice(Math.floor(randScenes() * 2), 0, ...drawScene(randScenes));
      }

      if (ONLY !== undefined && !ONLY.includes(i)) {
        continue;
      }

      if ((await run(steps, autosave, counts, lying)) === null) {
        continue;
      }

      failed.push(`run ${i}: ${await shorten(steps, autosave, lying)}`);
    }

    expect(failed).toEqual([]);

    if (process.env.ACC_COUNTS) {
      expect.fail(JSON.stringify(counts));
    }

    if (ONLY !== undefined) {
      return;
    }

    for (const [key, most] of [
      [REFUSED, REFUSED_AT_MOST],
      [UNSEEN, UNSEEN_AT_MOST],
    ] as const) {
      expect(counts[key] ?? 0, key).toBeLessThanOrEqual(Math.ceil((most * RUNS) / 400));
    }

    for (const [key, least, rare] of lying ? [...REACHED, ...REACHED_LYING] : REACHED) {
      expect(counts[key] ?? 0, key).toBeGreaterThanOrEqual(
        rare ? least : Math.floor((least * RUNS) / 400),
      );
    }
  },
  900_000,
);
