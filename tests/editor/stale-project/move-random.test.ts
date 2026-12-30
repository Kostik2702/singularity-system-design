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
import {
  SCHEMA_D,
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  schemaOf,
  toJsonText,
} from '@tests/storage/stale-project/support';
import type { RawEntry } from '@tests/storage/stale-project/support';
import { Meddler } from '@tests/storage/stale-project/meddler';
import type { Event } from '@tests/storage/stale-project/meddler';
import { CONTRACTS_PATH_X, edited } from './stage';
import type { Stage } from './stage';
import { OF_SCHEMA_Z, docOf, guardOf, mine } from './move';

afterEach(() => vi.useRealTimers());

function mulberry32(seed: number): () => number {
  let state = seed;

  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);

    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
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
  mid: { callNumber: number; act: Outside }[];
  failures: number[];
  answer: 'save' | 'discard';
  /** What the user does right before the call number `callNumber` of the action. */
  hands?: { callNumber: number; act: Hand }[];
}

function draw(random: () => number): Step {
  const pick = <Item>(all: readonly Item[]): Item => all[Math.floor(random() * all.length)]!;
  const kind = pick(KINDS);
  const many = random();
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
    mid.push({ callNumber: 1 + Math.floor(random() * 16), act: pick(OUTSIDE) });
  }

  return {
    kind,
    between: random() < 0.35 ? pick(OUTSIDE) : undefined,
    mid,
    failures: random() < 0.25 ? [1 + Math.floor(random() * 16)] : [],
    answer: pick(['save', 'discard'] as const),
  };
}

function drawHands(random: () => number): NonNullable<Step['hands']> {
  return Array.from({ length: Math.floor(random() * 3) }, () => ({
    callNumber: 1 + Math.floor(random() * 16),
    act: HANDS[Math.floor(random() * HANDS.length)]!,
  }));
}

/** The way to an unedited save over what lies there, too long for chance: saved, X goes, Z is renamed, a half returns. */
function drawScene(random: () => number): Step[] {
  const pick = <Item>(all: readonly Item[]): Item => all[Math.floor(random() * all.length)]!;
  const plain = { mid: [], failures: [], answer: 'save' } as const;
  const save = (between?: Outside): Step => ({
    ...plain,
    mid: [],
    kind: 'save',
    between,
    failures: random() < 0.5 ? [1 + Math.floor(random() * 10)] : [],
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
    save(random() < 0.5 ? pick(back) : undefined),
  ];
}

type Counts = Record<string, number>;

function last<Item>(all: readonly Item[]): Item | undefined {
  return all[all.length - 1];
}

function json<Value>(content: string | null | undefined): Value | null {
  try {
    return JSON.parse(content ?? '') as Value;
  } catch {
    return null;
  }
}

/** The value whatever the order of its keys. */
function flat(value: unknown): string {
  return JSON.stringify(value, (key, item: unknown) => {
    if (key === LYING) {
      return undefined;
    }

    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      return item;
    }

    return Object.fromEntries(
      Object.entries(item).sort(([leftKey], [rightKey]) => (leftKey < rightKey ? -1 : 1)),
    );
  });
}

/** SSD-893: contracts of an edge that no sheet of X has; the window never shows them, so `flat` passes them over. */
const LYING = 'e_9';

function hasLying(content: string | null | undefined): boolean {
  return (json<{ edges?: Record<string, unknown[]> }>(content)?.edges?.[LYING]?.length ?? 0) > 0;
}

function withLying(content: string, mark: string): string {
  const doc = JSON.parse(content) as { edges: Record<string, unknown[]> };

  doc.edges[LYING] = [{ id: 'c_9', form: 'http', method: 'GET', path: `/${mark}` }];

  return toJsonText(doc);
}

function entriesIn(content: string | null) {
  return json<{ schemas: RawEntry[] }>(content)?.schemas ?? [];
}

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
  const note = (key: string) => {
    counts[key] = (counts[key] ?? 0) + 1;

    return counts[key];
  };

  vi.useFakeTimers();
  let meddler!: Meddler;
  const stage: Stage = await edited({
    autosave,
    seeds: [SCHEMA_X, SCHEMA_Z, SCHEMA_D],
    wrap: (tap, world) => {
      if (lying) {
        void world
          .get(CONTRACTS_PATH_X)
          .then((contracts) => world.put(CONTRACTS_PATH_X, withLying(contracts, 'load')));
      }

      meddler = new Meddler(tap, world.dir);

      return meddler;
    },
  });
  // `meddler.outside` acts past the window: with the tap under it only the calls of the window are numbered
  const { world: room } = stage;
  const manifest = room.path('project.json');
  const ofSchemaZ = await room.get(OF_SCHEMA_Z[1]);
  const mark = (content: string, tag: string) => (lying ? withLying(content, tag) : content);
  const first = {
    schemaText: await room.get(SCHEMA_X.file),
    contracts: mark(await room.get(CONTRACTS_PATH_X), 'first'),
  };
  let count = 0;
  /** Contents this window did not write: each is put once. */
  const foreign = new Set<string>();
  const put = async (file: string, content: string) => {
    foreign.add(content);
    await room.put(file, content);
  };

  const erase = async (file: string) => ((await room.has(file)) ? room.remove(file) : undefined);
  const windowFile = () =>
    stage.session
      .getSnapshot()
      .project.manifest.schemas.find((listedEntry) => listedEntry.id === SCHEMA_X.id)?.file ??
    SCHEMA_X.file;
  const act = async (what: Outside): Promise<void> => {
    const all = await room.entries();
    const sheetFile =
      all.find((listedEntry) => listedEntry.id === SCHEMA_X.id)?.file ?? windowFile();
    const windowContractsPath = contractsFileOf(sheetFile);
    const taken = all.some(
      (listedEntry) => listedEntry.id !== SCHEMA_X.id && listedEntry.file === sheetFile,
    );
    const drop = () =>
      room.edit((list) => list.filter((listedEntry) => listedEntry.id !== SCHEMA_X.id));

    // the files of Y are its own: this program does not spoil them
    if (taken) {
      return drop();
    }

    const back = async () => {
      if (!all.some((listedEntry) => listedEntry.id === SCHEMA_X.id)) {
        await room.edit((list) => [...list, { id: SCHEMA_X.id, file: sheetFile, name: 'x' }]);
      }
    };

    if (what.startsWith('the entry goes') || what.startsWith('the entry and')) {
      await drop();
    }

    count += 1;

    switch (what) {
      case 'X goes with its files':
        await drop();
        await erase(sheetFile);

        return erase(windowContractsPath);
      case 'the entry and S go':
      case 'S goes':
        return erase(sheetFile);
      case 'the entry and C go':
      case 'C goes':
        return erase(windowContractsPath);
      case 'the entry returns':
        return back();
      case 'X returns whole':
        await room.put(sheetFile, first.schemaText);
        await room.put(windowContractsPath, first.contracts);

        return back();
      case 'S returns':
        return room.put(sheetFile, first.schemaText);
      case 'S returns, C changes':
        await room.put(sheetFile, first.schemaText);

        return put(windowContractsPath, mark(mine(`theirs ${count}`), `t${count}`));
      case 'C returns':
        return room.put(windowContractsPath, first.contracts);
      case 'C changes':
      case 'the entry goes, C changes':
        return put(
          windowContractsPath,
          count % 2 ? mark(mine(`theirs ${count}`), `t${count}`) : mine(`theirs ${count}`),
        );
      case 'the entry goes, C is of Z':
        return put(windowContractsPath, toJsonText(contractsOf(SCHEMA_Z.id, `/z${count}`)));
      case 'the entry goes, C is of a gone schema':
        return put(windowContractsPath, toJsonText(contractsOf('sch_gone', `/gone${count}`)));
      case 'the entry goes, C is newer':
        return put(windowContractsPath, mine(`newer ${count}`, { formatVersion: 99 }));
      case 'Y takes the place':
        await drop();
        await put(sheetFile, toJsonText(schemaOf(`sch_y${count}`, 'x')));
        await put(windowContractsPath, toJsonText(contractsOf(`sch_y${count}`)));

        return room.edit((list) => [...list, { id: `sch_y${count}`, file: sheetFile, name: 'x' }]);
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
  const inWindow = () => sheetOf(stage.editor().schema as unknown as Sheet);

  asked.add(inWindow()).add(sheetOf(json<Sheet>(first.schemaText)!));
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
      schemaRevision,
      contractsRevision,
    } = stage.editor();
    const idle = stage.open().persistence.underWay() === null;

    if (
      idle &&
      !schemaDirty &&
      !contractsDirty &&
      isLostBarShown(stage.session.getSnapshot(), autosave)
    ) {
      bare = { from: meddler.events.length, schema: schemaRevision, contracts: contractsRevision };
    }

    return stage.save();
  };

  /** Nothing is edited since that save was asked for. */
  const unedited = () =>
    bare?.schema === stage.editor().schemaRevision &&
    bare.contracts === stage.editor().contractsRevision;
  /** A save wrote the sheet; a rename only puts the name into the one that lies there. */
  const wroteSheet = (sheetFile: string) => (event: Event) =>
    event.who === 'window' &&
    event.path === sheetFile &&
    event.op === 'writeText' &&
    !event.failed &&
    !renames.has(event);
  /** The last pass of that save has found the sheet of X on the disk; what it wrote there after is an edit made since. */
  const foundSheet = (sheetFile: string, still = unedited()): boolean => {
    const wrote = wroteSheet(sheetFile);

    if (bare === null) {
      return false;
    }

    const own = meddler.events.slice(bare.from).filter((event) => event.who === 'window');

    return own.some((event, i) => {
      if (
        event.path !== sheetFile ||
        !event.op.startsWith('read') ||
        json<Sheet>(event.after)?.id !== SCHEMA_X.id
      ) {
        return false;
      }

      // a sheet written by this very save counts as found only by the pass that comes after a refusal of project.json
      const mineAt = own.slice(0, i).findLastIndex(wrote);

      if (
        mineAt !== -1 &&
        !own.slice(mineAt, i).some((other) => other.path === manifest && other.failed)
      ) {
        // unless another program has replaced it since
        const replaced = meddler.events.some(
          (other) =>
            other.who === 'outside' &&
            other.path === sheetFile &&
            other.at > own[mineAt]!.at &&
            other.at < event.at,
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
    const { persistence, store } = stage.open();

    if (followed === persistence) {
      return;
    }

    followed = persistence;
    persistence.subscribe(() => {
      if (persistence.status === 'saving') {
        passes.push({ at: meddler.now(), dirty: store.getState().hasUnsavedSchema });
      }
    });
  };

  const bringsBack = (event: Event) => {
    const pass = passes.findLast((earlier) => earlier.at < event.at);

    if (pass === undefined || pass.dirty) {
      return false;
    }

    const looks = meddler.events.filter(
      (other) =>
        other.who === 'window' && other.at > pass.at && other.at < event.at && !other.failed,
    );

    return looks.some(
      (other) =>
        (other.path === manifest && other.op === 'readText' && !hasX(other.after)) ||
        (other.path === event.path && other.op.startsWith('read') && other.after === null),
    );
  };

  /** The user in the middle of an action; `saves` while one that asks for a save runs. */
  let saves = false;
  const hand = (what: Hand) => {
    if (stage.session.getSnapshot().session === null || stage.open().schemaId !== SCHEMA_X.id) {
      return;
    }

    note(`meanwhile: ${what}`);

    if (what === 'sheet') {
      stage.move((title += 1) + 500);
    }

    if (what === 'field' && docOf(stage) !== null) {
      stage.retitle(`t${(title += 1)}`);
    }

    if (what === 'reverse' && docOf(stage) !== null) {
      stage.reverse();
    }

    if (what === 'undo') {
      stage.editor().undo();
    }

    if (what !== 'save') {
      return;
    }

    saves = true;
    void saveAsked();
  };

  const changes = (path: string): Event | undefined =>
    meddler.events.findLast(
      (event) =>
        event.path === path &&
        (event.who === 'outside' || (/^(write|remove)/.test(event.op) && !event.failed)),
    );
  const hasX = (content: string | null) =>
    entriesIn(content).some((listed) => listed.id === SCHEMA_X.id);
  /**
   * SSD-934: the screen of X was left by "Don't save" while another program had taken its entry out of project.json.
   * What was written before is of a save that was given up: "saved" over X opened again promises no entry, until this
   * window writes X anew or has put the entry back. The sheet on the disk is still judged.
   */
  let givenUpAt = 0;
  let lacked: boolean;
  /** The window read project.json without X, and put X there; what went after that reading is not seen (Р-23). */
  const returns = () =>
    meddler.events.filter((event, i) => {
      if (
        event.who !== 'window' ||
        event.path !== manifest ||
        event.op !== 'writeText' ||
        event.failed
      ) {
        return false;
      }

      const read = meddler.events
        .slice(0, i)
        .findLast(
          (other) =>
            other.who === 'window' &&
            other.path === manifest &&
            other.op === 'readText' &&
            !other.failed,
        );

      return !hasX(read?.after ?? null) && hasX(event.after);
    });
  const wait = async (promise: Promise<unknown>, ms = 30_000): Promise<boolean> => {
    let done = false;

    promise.then(
      () => {
        done = true;
      },
      () => {
        done = true;
      },
    );

    for (let spent = 0; !done && spent < ms; spent += 5) {
      await vi.advanceTimersByTimeAsync(5);
    }

    return done;
  };

  const rest = async () => {
    await vi.advanceTimersByTimeAsync(autosave ? 1200 : 5);

    if (stage.session.getSnapshot().session !== null) {
      await wait(Promise.resolve(stage.open().persistence.underWay()));
    }
  };

  /**
   * SSD-893: a file of X with contracts of an edge that no sheet has is not written over until its copy lies beside it.
   * Let through: another program put the file there after the last look of the window at it (Р-23).
   */
  let judged = 0;
  const judgeLying = async (): Promise<string | null> => {
    const beside = await meddler.files();
    const since = meddler.events.slice(judged);

    judged = meddler.events.length;

    for (const event of since) {
      if (event.who !== 'window' || event.op !== 'writeText' || event.failed) {
        continue;
      }

      if (
        !event.path.endsWith('.contracts.json') ||
        !hasLying(event.before) ||
        hasLying(event.after)
      ) {
        continue;
      }

      if (json<Doc>(event.before)?.schemaId !== SCHEMA_X.id) {
        continue;
      }

      if (
        [...beside].some(
          ([path, content]) => path.endsWith('.bak.json') && content === event.before,
        )
      ) {
        note('a lying edge, copied');
        continue;
      }

      const look = meddler.events.findLast(
        (other) =>
          other.who === 'window' &&
          other.path === event.path &&
          other.op.startsWith('read') &&
          !other.failed &&
          other.at < event.at,
      );

      if (look?.after === event.before) {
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

    const events = meddler.events.slice(from);
    const own = events.filter((event) => event.who === 'window');

    if (own.length > 160) {
      return `${own.length} calls`;
    }

    const files = await meddler.files();

    for (const [i, event] of events.entries()) {
      if (event.who !== 'window' || event.failed || !/^(write|remove)/.test(event.op)) {
        continue;
      }

      const sheetNow = json<Sheet>(event.after);

      if (
        event.op === 'writeText' &&
        sheetNow?.id === SCHEMA_X.id &&
        sheetNow.layout !== undefined
      ) {
        if (!autosave && !saves && kind !== 'rename X' && !asked.has(sheetOf(sheetNow))) {
          if (!bringsBack(event)) {
            return 'an unsaved sheet was written unasked';
          }

          note('let: the sheet was edited inside the pass that brings X back');
        }

        asked.add(sheetOf(sheetNow));
      }

      if (event.path === manifest) {
        const now = entriesIn(event.after).find((listed) => listed.id === SCHEMA_X.id);

        if (now === undefined || !returns().includes(event)) {
          continue;
        }

        // rule (e): X does not come to project.json without its file; what went after the last look is not seen
        const sheetFile = room.path(now.file);
        const upto = meddler.events.slice(0, from + i);
        const there = upto.findLast((other) => other.path === sheetFile);
        const sheet = there === undefined ? first.schemaText : there.after;

        // a file that cannot be read is taken for one that is there (FR-8 of SSD-789)
        if (sheet === null && there?.who === 'window' && !there.failed) {
          return 'X is in project.json without x.json';
        }

        note('X came back');
        continue;
      }

      if (event.path === room.path(OF_SCHEMA_Z[1])) {
        return 'the contracts of Z were written';
      }

      if (event.before === null || event.before === event.after || !foreign.has(event.before)) {
        continue;
      }

      if (event.path.endsWith('.bak.json')) {
        return 'a copy was changed';
      }

      const isContractsPath = event.path.endsWith('.contracts.json');
      const owner = isContractsPath
        ? json<Doc>(event.before)?.schemaId
        : json<Sheet>(event.before)?.id;
      const newer = json<{ formatVersion: number }>(event.before)?.formatVersion === 99;

      // the user deleted X here: its files go, and so does one of no schema that the deletion knows (rule 5 of SSD-777)
      if (kind === 'delete X' && event.op === 'remove') {
        continue;
      }

      const put = meddler.events.findLast(
        (other) => other.path === event.path && other.who === 'outside' && other.at < event.at,
      )!;
      // a write decides by what its own pass has read, and a pass begins with project.json
      const pass =
        meddler.events.findLast(
          (other) => other.path === manifest && other.op === 'readText' && other.at < event.at,
        )?.at ?? 0;
      const looks = meddler.events.filter(
        (other) =>
          other.who === 'window' &&
          other.path === event.path &&
          other.op.startsWith('read') &&
          !other.failed &&
          other.at > pass &&
          other.at < event.at,
      );
      const looked = looks.some((other) => other.at > put.at);

      // nobody edited the contracts here, so the file is read before it is written (G-28)
      if (!looked) {
        if (settled && isContractsPath && looks.length === 0) {
          return 'contracts nobody changed were written unseen';
        }

        // put there after the look, or edited contracts over a file that came before the first save: both in Р-23
        note('limit: not seen');
        continue;
      }

      if (owner === SCHEMA_Z.id || newer) {
        return `${newer ? 'a newer file' : 'the file of Z'} was changed`;
      }

      if (owner === SCHEMA_X.id && !settled) {
        // the edited contracts of X replace the ones of X
        continue;
      }

      // the same document in other bytes: nothing of it is lost
      const after = json<object>(event.after);

      if (isContractsPath && after !== null && flat(after) === flat(json(event.before))) {
        note('let: the same contracts in other bytes');
        continue;
      }

      if (
        ![...files].some(
          ([file, content]) => file.endsWith('.bak.json') && content === event.before,
        )
      ) {
        return `${event.path} of ${owner} is lost`;
      }

      note('copied');
    }

    const copies = [...files]
      .filter(([file]) => file.endsWith('.bak.json'))
      .map(([, content]) => content);
    const theirs = copies.filter((content) => foreign.has(content));

    if (new Set(theirs).size !== theirs.length) {
      // SSD-946, G-8: a second copy is let through only when the last thing the window did before writing it, the listing
      // of the folder aside, was a refused read of an earlier copy of the same bytes: it could not know them
      const made = meddler.events.filter(
        (event) =>
          event.who === 'window' &&
          event.op === 'writeBytes' &&
          !event.failed &&
          event.path.endsWith('.bak.json') &&
          foreign.has(event.after!) &&
          files.has(event.path),
      );

      if (made.length !== theirs.length) {
        return 'two copies of the same bytes';
      }

      for (const [i, event] of made.entries()) {
        const twins = made.slice(0, i).filter((other) => other.after === event.after);

        if (twins.length === 0) {
          continue;
        }

        const prior = meddler.events.findLast(
          (other) => other.who === 'window' && other.op !== 'list' && other.at < event.at,
        );
        const unread = prior?.op === 'readBytes' && prior.failed;

        if (!unread || !twins.some((other) => other.path === prior.path)) {
          return 'two copies of the same bytes';
        }

        note('let: the earlier copy could not be read');
      }
    }

    if ((await room.get(OF_SCHEMA_Z[1])) !== ofSchemaZ) {
      return 'the contracts of Z changed';
    }

    return null;
  };

  /** Rule (a): the window says "saved". */
  const judgeSaved = async (doc: ReturnType<typeof docOf>): Promise<string | null> => {
    const outside = meddler.events.findLast((event) => event.who === 'outside')?.at ?? 0;
    const entry = (await room.entries()).find((listedEntry) => listedEntry.id === SCHEMA_X.id);

    if (entry === undefined) {
      // the record went after that save: what lay beside the sheet and stayed is remembered all the same
      const [windowSheetPath, windowContractsFile] = [
        room.path(windowFile()),
        room.path(contractsFileOf(windowFile())),
      ];
      const lies = (await meddler.files()).get(windowContractsFile);
      const same = bare !== null && bare.contracts === stage.editor().contractsRevision;

      if (
        doc !== null &&
        same &&
        json<Doc>(lies)?.schemaId === SCHEMA_X.id &&
        foundSheet(windowSheetPath)
      ) {
        if (changes(windowContractsFile)?.who === 'outside' && flat(json(lies)) !== flat(doc)) {
          note('let: what lay there stays, the record is gone since');
          left = { there: lies!, doc: flat(doc) };
        }
      }

      const ofX = meddler.events.findLast(
        (event) =>
          event.who === 'window' &&
          event.op === 'writeText' &&
          !event.failed &&
          !(renames.has(event) && !event.path.endsWith('.contracts.json')) &&
          event.path !== manifest &&
          [json<Sheet>(event.after)?.id, json<Doc>(event.after)?.schemaId].includes(SCHEMA_X.id),
      );

      if (ofX === undefined || ofX.at < outside) {
        return null;
      }

      const back = meddler.events.some(
        (event) =>
          event.at > givenUpAt &&
          event.who === 'window' &&
          event.path === manifest &&
          event.op === 'writeText' &&
          !event.failed &&
          hasX(event.after),
      );

      if (ofX.at > givenUpAt || back) {
        return 'saved, X is not in the project';
      }

      const there = json<Sheet>(await room.get(windowFile()).catch(() => null));

      if (there?.id !== SCHEMA_X.id || sheetOf(there) !== inWindow()) {
        return 'saved, X was given up, and the sheet on the disk is not of the window';
      }

      note('saved, X was given up');

      return null;
    }

    const [sheetFile, windowContractsPath] = [
      room.path(entry.file),
      room.path(contractsFileOf(entry.file)),
    ];
    const back = last(returns())?.at ?? 0;
    const files = await meddler.files();
    const sheet = json<Sheet>(files.get(sheetFile));
    // put there between the last look at the file and the write of project.json, or that look failed: the gap is not
    // closed (Р-23)
    const unseen = (path: string) => {
      const look = meddler.events.findLast(
        (event) => event.path === path && event.op !== 'exists' && event.at < back,
      );

      return look !== undefined && (look.who === 'outside' || look.failed);
    };

    if (back > outside && sheet?.id !== SCHEMA_X.id && !unseen(sheetFile)) {
      return 'saved, X came back without its schema';
    }

    const { schema } = stage.editor();

    if (!theirSheet && changes(sheetFile)?.who === 'window') {
      if (
        sheet?.edges[0]!.from.node !== schema.edges[0]!.from.node ||
        sheet?.layout.nodes.n_1.x !== schema.layout.nodes.n_1!.x
      ) {
        return 'saved, the sheet on the disk is another';
      }
    }

    const put = changes(windowContractsPath);

    // as that save left it, until the contracts are edited or written
    if (
      doc !== null &&
      put?.who === 'outside' &&
      left !== null &&
      left.there === files.get(windowContractsPath) &&
      left.doc === flat(doc)
    ) {
      return null;
    }

    if (doc !== null && bare !== null && put?.who === 'outside') {
      const there = files.get(windowContractsPath);

      if (json<Doc>(there)?.schemaId === SCHEMA_X.id) {
        if (bare.contracts === stage.editor().contractsRevision && foundSheet(sheetFile)) {
          if (flat(json(there)) === flat(doc)) {
            return null;
          }

          note('saved, what lay there stays');
          left = { there: there!, doc: flat(doc) };

          return null;
        }

        // the sheet is of this save, and these contracts lay there when it began (G-56)
        const lay = meddler.events.indexOf(put) < bare.from;
        const wrote = meddler.events.slice(bare.from).some(wroteSheet(sheetFile));

        if (unedited() && lay && wrote && flat(json(there)) !== flat(doc)) {
          return 'saved, other contracts lie beside the sheet of this save';
        }
      }
    }

    if (
      doc !== null &&
      (changes(windowContractsPath)?.who === 'window' ||
        (back > outside && !unseen(windowContractsPath)))
    ) {
      const blind = meddler.events.some(
        (event) => event.failed && event.path === windowContractsPath && event.at > outside,
      );

      if (flat(json(files.get(windowContractsPath))) !== flat(doc) && !blind) {
        return 'saved, the contracts on the disk are others';
      }

      note(back > outside ? 'saved, X came back' : 'saved');
    }

    // SSD-931: with X in the project "saved" means that the contracts of the window lie beside it. Another file there is
    // of a program that put it after all this window did with that file and after the record of X came back, or right
    // after the window wrote it in the same action (the gap before the write of project.json, Р-23)
    if (doc !== null && flat(json(files.get(windowContractsPath))) !== flat(doc)) {
      const ours = meddler.events.filter(
        (event) => event.who === 'window' && event.path === windowContractsPath && !event.failed,
      );
      const wrote = ours.findLast((event) => event.op === 'writeText')?.at ?? 0;
      const raced =
        put?.who === 'outside' &&
        put.at > wrote &&
        wrote > 0 &&
        !starts.some((at) => at >= wrote && at < put.at);

      if (!raced && (put?.at ?? 0) < Math.max(back, last(ours)?.at ?? 0)) {
        // SSD-976: the write was refused, for the contracts of another schema or of a newer format lay there, and "Undo"
        // brought the window back to what it had written; it says "saved" and has written no contracts since
        const look = json<Doc & { formatVersion: number }>(
          ours.findLast((event) => event.op === 'readBytes' && event.at > wrote)?.after,
        );
        const refused = look?.schemaId === SCHEMA_Z.id || look?.formatVersion === 99;
        const written = ours.findLast((event) => event.op === 'writeText')?.after;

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
    const [sheetFile, windowContractsPath] = [room.path(file), room.path(contractsFileOf(file))];

    if (
      theirSheet ||
      changes(sheetFile)?.who === 'outside' ||
      changes(windowContractsPath)?.who === 'outside'
    ) {
      return null;
    }

    const files = await meddler.files();
    const [sheet, doc] = [
      json<Sheet>(files.get(sheetFile)),
      json<Doc>(files.get(windowContractsPath)),
    ];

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
      const busy = () => stage.session.getSnapshot().isBusy;

      for (
        let index = 0;
        index < 2000 && !out() && stage.question() === null && busy();
        index += 1
      ) {
        await vi.advanceTimersByTimeAsync(5);
      }

      if (out()) {
        return 'out';
      }

      const question = stage.question();

      // refused with a notice: a save or a load failed
      if (question === null) {
        return busy() ? 'the way out hangs' : 'stays';
      }

      const closed = question.hasHalfSavedLink === true;

      if (closed) {
        note('"Don’t save" is closed');
      }

      if (i > 0 || (closed && step.answer === 'discard')) {
        stage.session.answerLeave('cancel');
        await vi.advanceTimersByTimeAsync(20);

        return 'stays';
      }

      if (step.answer === 'discard' && !stage.open().persistence.hasSettledContracts()) {
        gaveUp = true;
      }

      if (step.answer === 'discard') {
        // who took the entry out last: a window that drops it itself is not forgiven
        const taken = meddler.events.findLast(
          (event) => event.path === manifest && hasX(event.before) && !hasX(event.after),
        );

        lacked =
          taken?.who === 'outside' &&
          !(await room.entries()).some((listedEntry) => listedEntry.id === SCHEMA_X.id);
      }

      if (step.answer === 'save') {
        saves = true;
      }

      stage.session.answerLeave(step.answer);
    }

    return 'stays';
  };

  for (const [i, step] of steps.entries()) {
    const label = `step ${i} (${step.kind})`;

    meddler.arm([], []);
    follow();
    starts.push(meddler.now());

    if (step.between !== undefined) {
      await meddler.outside(() => act(step.between!));
    }

    const from = meddler.events.length;
    const doc = docOf(stage);
    // nothing of the contracts is unsaved, and this action does not edit them
    const hands = step.hands ?? [];
    const settled =
      stage.open().persistence.hasSettledContracts() &&
      !['field', 'reverse', 'undo', 'redo'].includes(step.kind) &&
      hands.every(({ act: what }) => what === 'sheet' || what === 'save');

    gaveUp = false;
    lacked = false;
    saves = step.kind === 'save' || (step.kind === 'close' && step.answer === 'save');

    if (!stage.editor().hasUnsavedSchema) {
      asked.add(inWindow());
    }

    const session = stage.open();
    const pressed = bare !== null && unedited();

    meddler.arm(
      [
        ...step.mid.map(({ callNumber: at, act: what }) => [at, () => act(what)] as const),
        ...hands.map(({ callNumber: at, act: what }) => [at, async () => hand(what)] as const),
      ] as never,
      step.failures,
    );
    let ended = false;
    let gone = false;

    switch (step.kind) {
      case 'sheet':
        stage.move(100 + i);
        break;
      case 'field':
        stage.retitle(`t${(title += 1)}`);
        break;
      case 'reverse':
        stage.reverse();
        break;
      case 'undo':
        stage.editor().undo();
        break;
      case 'redo':
        stage.editor().redo();
        break;
      case 'save':
        if (!(await wait(saveAsked()))) {
          return `${label}: the save does not end`;
        }

        break;
      case 'rename X':
      case 'rename Z':
        if (
          !(await wait(
            stage.session.rename(step.kind === 'rename X' ? SCHEMA_X.id : SCHEMA_Z.id, `n${i}`),
          ))
        ) {
          return `${label}: does not end`;
        }

        break;
      case 'delete D':
        if (!(await wait(stage.session.remove(SCHEMA_D.id)))) {
          return `${label}: does not end`;
        }

        break;
      case 'delete X': {
        if (!(await wait(stage.session.remove(SCHEMA_X.id)))) {
          return `${label}: does not end`;
        }

        gone = stage.open() !== session;
        break;
      }

      case 'create': {
        let made = false;
        const making = stage.session.create(`n${i}`).then(() => {
          made = true;

          return made;
        });
        const how = await answered(step, () => made);

        await wait(making);

        if (!['out', 'stays'].includes(how)) {
          return `${label}: ${how}`;
        }

        if (stage.open() !== session) {
          ended = true;
          note('created, and it opened');
          // K-8: X is not on the screen any more, so what came back with this action has its contracts
          const entry = (await room.entries()).find(
            (listedEntry) => listedEntry.id === SCHEMA_X.id,
          );
          const at = last(returns())?.at ?? 0;
          const outside = meddler.events.findLast((event) => event.who === 'outside')?.at ?? 0;

          if (gaveUp) {
            note('created, the contracts were given up');
          } else if (
            entry &&
            settled &&
            doc &&
            at > outside &&
            at >= (meddler.events[from]?.at ?? Infinity)
          ) {
            const there = json(await room.get(contractsFileOf(entry.file)).catch(() => null));
            const sheetFile = room.path(entry.file);
            // refused before, that save goes on here: over the sheet of X what lies there stays
            const stays =
              pressed &&
              changes(room.path(contractsFileOf(entry.file)))?.who === 'outside' &&
              foundSheet(sheetFile, true);
            // changed right at the write of project.json that brings X back: no call of the window lies between (Р-23)
            const windowContractsPath = room.path(contractsFileOf(entry.file));
            const calls = meddler.events.filter((event) => event.who === 'window' && event.at < at);
            const seen = last(calls)?.at ?? 0;
            const raced = meddler.events.some(
              (event) =>
                event.who === 'outside' &&
                event.path === windowContractsPath &&
                event.at > seen &&
                event.at < at,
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
        stage.session.select(SCHEMA_Z.id);
        const how = await answered(step, () => stage.open().schemaId === SCHEMA_Z.id);

        if (!['out', 'stays'].includes(how)) {
          return `${label}: ${how}`;
        }

        if (how === 'stays') {
          break;
        }

        if (lacked) {
          givenUpAt = meddler.now();
        }

        if (step.answer === 'discard') {
          const half = await judgeLeft();

          if (half !== null) {
            return `${label}: ${half}`;
          }
        }

        await rest();
        meddler.arm([], []);
        stage.session.select(SCHEMA_X.id);
        await vi.advanceTimersByTimeAsync(50);

        if (stage.open().schemaId !== SCHEMA_X.id) {
          return judgeEvents(from, settled, step.kind);
        }

        await stage.open().contracts.enter();

        if (docOf(stage) === null) {
          return judgeEvents(from, settled, step.kind);
        }

        // the window has now what the disk had
        theirSheet = true;
        halfLoaded = isHalf(
          stage.editor().schema as unknown as Sheet,
          docOf(stage) as unknown as Doc,
        );
        break;
      }

      case 'leave': {
        stage.session.leave();
        const how = await answered(step, () => stage.onLeave.mock.calls.length > 0);

        if (!['out', 'stays'].includes(how)) {
          return `${label}: ${how}`;
        }

        ended = how === 'out';
        break;
      }

      case 'close': {
        const { guard, close } = guardOf(stage, { isAutosaveOn: autosave });
        const closing = close();
        let done = false;
        let asked = 0;

        void closing.done.then(() => {
          done = true;
        });

        for (let index = 0; index < 2000 && !done; index += 1) {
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
      const outside = meddler.events.slice(from).some((event) => event.who === 'outside');

      if (!outside && (await room.fileOf(SCHEMA_X.id)) !== undefined) {
        return `${label}: X is in the project`;
      }

      await vi.advanceTimersByTimeAsync(2500);

      if (!outside && (await room.fileOf(SCHEMA_X.id)) !== undefined) {
        return `${label}: X came back`;
      }

      note('X removed here');

      return judgeEvents(from, settled, step.kind);
    }

    if (!ended) {
      await rest();
    }

    if (step.kind === 'rename X') {
      for (const event of meddler.events.slice(from)) {
        renames.add(event);
      }
    }

    const file = room.path(windowFile());

    for (const event of meddler.events.slice(from)) {
      if (event.path !== file) {
        continue;
      }

      if (event.who === 'outside') {
        theirSheet = true;
      } else if (event.op === 'writeText' && !event.failed && step.kind !== 'rename X') {
        theirSheet = false;
      }
    }

    if (
      step.between !== undefined &&
      last(meddler.events.slice(0, from).filter((event) => event.path === file))?.who === 'outside'
    ) {
      const over = meddler.events
        .slice(from)
        .some(
          (event) =>
            event.path === file &&
            event.who === 'window' &&
            event.op === 'writeText' &&
            !event.failed,
        );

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

    note(stage.status());
    const { hasUnsavedContracts: contractsDirty } = stage.editor();

    if (
      docOf(stage) !== null &&
      !contractsDirty &&
      !stage.open().persistence.hasSettledContracts()
    ) {
      note('unedited contracts wait');
    }

    if (stage.status() === 'saved') {
      const why = await judgeSaved(docOf(stage));

      bare = null;

      if (why !== null) {
        return `${label}: ${why}`;
      }
    } else if (stage.status() === 'saving') {
      return `${label}: still saving`;
    }
  }

  // nobody is in the way any more: one save, and everything is there
  meddler.arm([], []);
  // the entry of X over the file of Y: Y came right before the write of project.json (Р-23)
  const sheetFile = (await room.entries()).find(
    (listedEntry) => listedEntry.id === SCHEMA_X.id,
  )?.file;

  if (
    sheetFile !== undefined &&
    json<Sheet>(await room.get(sheetFile).catch(() => null))?.id !== SCHEMA_X.id
  ) {
    await meddler.outside(() => erase(sheetFile));
  }

  const windowContractsPath = contractsFileOf(windowFile());

  if (await room.has(windowContractsPath)) {
    const there = await room.get(windowContractsPath);
    const doc = json<Doc & { formatVersion: number }>(there);

    if (doc?.schemaId === SCHEMA_Z.id || doc?.formatVersion === 99) {
      await meddler.outside(() => room.remove(windowContractsPath));
    }
  }

  stage.retitle('last');
  stage.move(7777);

  if (!(await wait(stage.save()))) {
    return 'the end: the save does not end';
  }

  if (stage.status() !== 'saved') {
    return `the end: ${stage.status()}, ${stage.error()?.code}`;
  }

  theirSheet = false;
  const entry = (await room.entries()).find((listedEntry) => listedEntry.id === SCHEMA_X.id);

  if (entry === undefined) {
    return 'the end: X is not in the project';
  }

  const sheet = json<Sheet>(await room.get(entry.file).catch(() => null));

  if (sheet?.id !== SCHEMA_X.id || sheet.layout.nodes.n_1.x !== 7777) {
    return 'the end: no sheet';
  }

  if (sheet.edges[0]!.from.node !== stage.editor().schema.edges[0]!.from.node) {
    return 'the end: the edge';
  }

  const doc = json(await room.get(contractsFileOf(entry.file)).catch(() => null));

  if (flat(doc) !== flat(docOf(stage))) {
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
      best.filter((_, index) => index !== i),
      ...step.mid.map((_, index) =>
        best.with(i, { ...step, mid: step.mid.filter((_, position) => position !== index) }),
      ),
      ...(step.hands ?? []).map((_, index) =>
        best.with(i, {
          ...step,
          hands: step.hands!.filter((_hand, position) => position !== index),
        }),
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
    const random = mulberry32(SEED);
    const randomHands = mulberry32(SEED + 1);
    const randomScenes = mulberry32(SEED + 2);
    const counts: Counts = {};
    const failed: string[] = [];

    for (let i = 0; i < RUNS + SCENES && failed.length < (process.env.ACC_ALL ? 40 : 1); i += 1) {
      const steps = Array.from({ length: 9 }, () => draw(random));
      const autosave = random() < 0.4;

      if (meanwhile) {
        for (const step of steps) {
          step.hands = drawHands(randomHands);
        }
      }

      if (i >= RUNS)
      // near the start: a run may end with any way out
      {
        steps.splice(Math.floor(randomScenes() * 2), 0, ...drawScene(randomScenes));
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
