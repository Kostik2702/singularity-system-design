// @vitest-environment node
// See docs/code/testing.md, "tests/editor/stale-project: random runs with an acting program".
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

/** The way to an unedited save over what lies there, too long for chance: saved, X goes, Z renamed, a half returns. */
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

/** contracts of an edge that no sheet of X has; the window never shows them, so `flat` passes them over */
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

interface Sheet {
  id: string;
  edges: { from: { node: string } }[];
  layout: { nodes: { n_1: { x: number } } };
}
interface Doc {
  schemaId: string;
  edges: { e_1?: { responsibility: { from?: string } }[] };
}

interface Setting {
  autosave: boolean;
  isLying: boolean;
}

interface Scene {
  all: RawEntry[];
  sheetFile: string;
  windowContractsPath: string;
}

interface Change {
  owner: string | undefined;
  isNewer: boolean;
  isContractsPath: boolean;
  isSettled: boolean;
  files: Map<string, string>;
}

interface Judging {
  kind: Kind | undefined;
  isSettled: boolean;
  files: Map<string, string>;
}

interface Beside {
  doc: ReturnType<typeof docOf>;
  lies: string | undefined;
  put: Event | undefined;
}

interface Written {
  path: string;
  outside: number;
  isCameBack: boolean;
}

interface Others {
  path: string;
  back: number;
}

interface Refusal {
  doc: ReturnType<typeof docOf>;
  wrote: number;
}

interface Seen {
  files: Map<string, string>;
  sheetFile: string;
  path: string;
  outside: number;
  back: number;
  unseen: (path: string) => boolean;
}

/** One step of a run: what was there before the action, and what the action has found out about itself. */
interface Turn {
  step: Step;
  i: number;
  label: string;
  from: number;
  doc: ReturnType<typeof docOf>;
  isSettled: boolean;
  session: ReturnType<Stage['open']>;
  isPressed: boolean;
  /** The way out was taken. */
  isEnded: boolean;
  /** X was deleted by the user. */
  isGone: boolean;
  /** The run ends with this step. */
  isOver?: boolean;
}

interface CameBack {
  entry: RawEntry;
  at: number;
}

interface Echo {
  event: Event;
  i: number;
}

interface Cut {
  step: Step;
  i: number;
}

interface Begun {
  sheetFile: string;
  began: { from: number };
}

async function run(
  steps: readonly Step[],
  { autosave, isLying }: Setting,
  counts: Counts,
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
      if (isLying) {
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
  const mark = (content: string, tag: string) => (isLying ? withLying(content, tag) : content);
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

  const erase = async (file: string) => {
    const isThere = await room.has(file);

    return isThere ? room.remove(file) : undefined;
  };

  const windowFile = () =>
    stage.session
      .getSnapshot()
      .project.manifest.schemas.find((listedEntry) => listedEntry.id === SCHEMA_X.id)?.file ??
    SCHEMA_X.file;
  const dropX = () =>
    room.edit((list) => list.filter((listedEntry) => listedEntry.id !== SCHEMA_X.id));

  const takePlace = async ({ sheetFile, windowContractsPath }: Scene) => {
    await dropX();
    await put(sheetFile, toJsonText(schemaOf(`sch_y${count}`, 'x')));
    await put(windowContractsPath, toJsonText(contractsOf(`sch_y${count}`)));

    return room.edit((list) => [...list, { id: `sch_y${count}`, file: sheetFile, name: 'x' }]);
  };

  const goWithFiles = async ({ sheetFile, windowContractsPath }: Scene) => {
    await dropX();
    await erase(sheetFile);

    return erase(windowContractsPath);
  };

  const listAgain = async ({ all, sheetFile }: Scene) => {
    if (!all.some((listedEntry) => listedEntry.id === SCHEMA_X.id)) {
      await room.edit((list) => [...list, { id: SCHEMA_X.id, file: sheetFile, name: 'x' }]);
    }
  };

  const returnWhole = async (scene: Scene) => {
    await room.put(scene.sheetFile, first.schemaText);
    await room.put(scene.windowContractsPath, first.contracts);

    return listAgain(scene);
  };

  const returnOtherContracts = async ({ sheetFile, windowContractsPath }: Scene) => {
    await room.put(sheetFile, first.schemaText);

    return put(windowContractsPath, mark(mine(`theirs ${count}`), `t${count}`));
  };

  const changeContracts = ({ windowContractsPath }: Scene) =>
    put(
      windowContractsPath,
      count % 2 ? mark(mine(`theirs ${count}`), `t${count}`) : mine(`theirs ${count}`),
    );
  const putContracts = (content: () => string) => (scene: Scene) =>
    put(scene.windowContractsPath, content());
  const eraseSheet = ({ sheetFile }: Scene) => erase(sheetFile);
  const eraseContracts = ({ windowContractsPath }: Scene) => erase(windowContractsPath);
  const outsideActions: Record<Outside, (scene: Scene) => Promise<unknown>> = {
    'X goes with its files': goWithFiles,
    // the drop of the entry above is all of it
    'the entry goes': () => Promise.resolve(),
    'the entry and S go': eraseSheet,
    'S goes': eraseSheet,
    'the entry and C go': eraseContracts,
    'C goes': eraseContracts,
    'the entry returns': listAgain,
    'X returns whole': returnWhole,
    'S returns': ({ sheetFile }) => room.put(sheetFile, first.schemaText),
    'S returns, C changes': returnOtherContracts,
    'C returns': ({ windowContractsPath }) => room.put(windowContractsPath, first.contracts),
    'C changes': changeContracts,
    'the entry goes, C changes': changeContracts,
    'the entry goes, C is of Z': putContracts(() =>
      toJsonText(contractsOf(SCHEMA_Z.id, `/z${count}`)),
    ),
    'the entry goes, C is of a gone schema': putContracts(() =>
      toJsonText(contractsOf('sch_gone', `/gone${count}`)),
    ),
    'the entry goes, C is newer': putContracts(() => mine(`newer ${count}`, { formatVersion: 99 })),
    'Y takes the place': takePlace,
  };

  const act = async (what: Outside): Promise<void> => {
    const all = await room.entries();
    const sheetFile =
      all.find((listedEntry) => listedEntry.id === SCHEMA_X.id)?.file ?? windowFile();
    const windowContractsPath = contractsFileOf(sheetFile);
    const isTaken = all.some(
      (listedEntry) => listedEntry.id !== SCHEMA_X.id && listedEntry.file === sheetFile,
    );

    // the files of Y are its own: this program does not spoil them
    if (isTaken) {
      await dropX();

      return;
    }

    const isEntryDropped = what.startsWith('the entry goes') || what.startsWith('the entry and');

    if (isEntryDropped) {
      await dropX();
    }

    count += 1;
    await outsideActions[what]({ all, sheetFile, windowContractsPath });
  };

  /** The other program put another x.json there, and the window has not saved its sheet over it since. */
  let hasTheirSheet = false;
  /**
   * The events of the renames of X: a refused one leaves its file written and is told by a notice, not by the status.
   */
  const renames = new Set<Event>();
  let title = 0;
  /** "Don't save" was answered while the contracts were unsaved: X may stay on the disk without them. */
  let hasGivenUp: boolean;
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
      hasUnsavedSchema: isSchemaDirty,
      hasUnsavedContracts: isContractsDirty,
      schemaRevision,
      contractsRevision,
    } = stage.editor();
    const isIdle = stage.open().persistence.underWay() === null;
    const isUntouched = isIdle && !isSchemaDirty && !isContractsDirty;

    if (isUntouched && isLostBarShown(stage.session.getSnapshot(), { isAutosaveOn: autosave })) {
      bare = { from: meddler.events.length, schema: schemaRevision, contracts: contractsRevision };
    }

    return stage.save();
  };

  /** Nothing is edited since that save was asked for. */
  const unedited = () =>
    bare?.schema === stage.editor().schemaRevision &&
    bare.contracts === stage.editor().contractsRevision;
  /** A save wrote the sheet; a rename only puts the name into the one that lies there. */
  const wroteSheet = (sheetFile: string) => (event: Event) => {
    const isWindowWrite = event.who === 'window' && event.op === 'writeText' && !event.hasFailed;

    return isWindowWrite && event.path === sheetFile && !renames.has(event);
  };

  const readsX = (event: Event, sheetFile: string) => {
    const isRead = event.path === sheetFile && event.op.startsWith('read');

    return isRead && json<Sheet>(event.after)?.id === SCHEMA_X.id;
  };

  const isReplaced = (sheetFile: string, mineAt: Event, event: Event) =>
    meddler.events.some((other) => {
      const isBetween = other.at > mineAt.at && other.at < event.at;

      return other.who === 'outside' && other.path === sheetFile && isBetween;
    });

  /** A sheet written by this very save counts as found only by the pass after a refusal of project.json. */
  const isOwnEcho = (sheetFile: string, own: Event[], { event, i }: Echo): boolean => {
    const mineAt = own.slice(0, i).findLastIndex(wroteSheet(sheetFile));
    const isRefused = () =>
      own.slice(mineAt, i).some((other) => other.path === manifest && other.hasFailed);

    const mine = own[mineAt];

    if (mine === undefined || isRefused()) {
      return false;
    }

    // unless another program has replaced it since
    if (!isReplaced(sheetFile, mine, event)) {
      return true;
    }

    note('let: the sheet of this save was replaced before it was read');

    return false;
  };

  /** The last pass of that save has found the sheet of X on the disk; what it wrote there after is a later edit. */
  const foundSheet = (sheetFile: string, { isStillNeeded } = { isStillNeeded: unedited() }) => {
    const wrote = wroteSheet(sheetFile);

    if (bare === null) {
      return false;
    }

    const own = meddler.events.slice(bare.from).filter((event) => event.who === 'window');

    return own.some((event, i) => {
      if (!readsX(event, sheetFile) || isOwnEcho(sheetFile, own, { event, i })) {
        return false;
      }

      return !isStillNeeded || !own.slice(i).some(wrote);
    });
  };

  /**
   * When a save began and whether the sheet was edited by then: with autosave off, a silent pass that brings X back
   * takes an edit made inside it along, one that begins over an edited sheet must not.
   */
  const passes: { at: number; isDirty: boolean }[] = [];
  let followed: unknown = null;
  const follow = () => {
    const { persistence, store } = stage.open();

    if (followed === persistence) {
      return;
    }

    followed = persistence;
    persistence.subscribe(() => {
      if (persistence.status === 'saving') {
        passes.push({ at: meddler.now(), isDirty: store.getState().hasUnsavedSchema });
      }
    });
  };

  const isLookBetween = (other: Event, after: number, before: number) => {
    const isBetween = other.at > after && other.at < before;

    return other.who === 'window' && !other.hasFailed && isBetween;
  };

  const showsLoss = (other: Event, path: string) => {
    const isListWithout = other.path === manifest && other.op === 'readText' && !hasX(other.after);
    const isNoFile = other.path === path && other.op.startsWith('read') && other.after === null;

    return isListWithout || isNoFile;
  };

  const bringsBack = (event: Event) => {
    const pass = passes.findLast((earlier) => earlier.at < event.at);

    if (pass === undefined || pass.isDirty) {
      return false;
    }

    const looks = meddler.events.filter((other) => isLookBetween(other, pass.at, event.at));

    return looks.some((other) => showsLoss(other, event.path));
  };

  /** The user in the middle of an action; `isSaving` while one that asks for a save runs. */
  let isSaving = false;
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

    isSaving = true;
    void saveAsked();
  };

  const isChange = (event: Event) =>
    event.who === 'outside' || (/^(write|remove)/.test(event.op) && !event.hasFailed);
  const changes = (path: string): Event | undefined =>
    meddler.events.findLast((event) => event.path === path && isChange(event));
  const hasX = (content: string | null) =>
    entriesIn(content).some((listed) => listed.id === SCHEMA_X.id);
  /**
   * X was left by "Don't save" after its entry was taken out, so what was written before promises no entry,
   * until this window writes X anew or puts the entry back. The sheet on the disk is still judged.
   */
  let givenUpAt = 0;
  let isLacking: boolean;
  /** The window read project.json without X and put X there; what went after that reading it could not see. */
  const isManifestCall = (event: Event, op: string) => {
    const isOwnManifest = event.who === 'window' && event.path === manifest;

    return isOwnManifest && event.op === op && !event.hasFailed;
  };

  const returns = () =>
    meddler.events.filter((event, i) => {
      if (!isManifestCall(event, 'writeText')) {
        return false;
      }

      const read = meddler.events
        .slice(0, i)
        .findLast((other) => isManifestCall(other, 'readText'));

      return !hasX(read?.after ?? null) && hasX(event.after);
    });
  const wait = async (promise: Promise<unknown>, ms = 30_000): Promise<boolean> => {
    let isDone = false;

    promise.then(
      () => {
        isDone = true;
      },
      () => {
        isDone = true;
      },
    );

    for (let spent = 0; !isDone && spent < ms; spent += 5) {
      await vi.advanceTimersByTimeAsync(5);
    }

    return isDone;
  };

  const rest = async () => {
    await vi.advanceTimersByTimeAsync(autosave ? 1200 : 5);

    if (stage.session.getSnapshot().session !== null) {
      await wait(Promise.resolve(stage.open().persistence.underWay()));
    }
  };

  /**
   * A file of X with contracts of an edge no sheet has is not written over before a copy of it lies beside.
   * Let through: another program put it there after the window's last look at it.
   */
  let judged = 0;
  /** The write takes an edge the sheet lacks out of a contracts file of X. */
  const dropsLying = (event: Event) => {
    const isWrite = event.who === 'window' && event.op === 'writeText' && !event.hasFailed;

    if (!isWrite || !event.path.endsWith('.contracts.json')) {
      return false;
    }

    const isDropped = hasLying(event.before) && !hasLying(event.after);

    return isDropped && json<Doc>(event.before)?.schemaId === SCHEMA_X.id;
  };

  const isCopied = (files: Iterable<[string, string]>, content: string | null) =>
    [...files].some(([path, text]) => path.endsWith('.bak.json') && text === content);

  const lookBefore = (event: Event) =>
    meddler.events.findLast(
      (other) =>
        other.path === event.path &&
        other.op.startsWith('read') &&
        isLookBetween(other, -Infinity, event.at),
    );

  const lostLying = (event: Event, beside: Map<string, string>): string | null => {
    if (!dropsLying(event)) {
      return null;
    }

    if (isCopied(beside, event.before)) {
      note('a lying edge, copied');

      return null;
    }

    const look = lookBefore(event);

    if (look?.after === event.before) {
      return `the contracts of an edge the sheet lacks are lost, seen by ${look.op}`;
    }

    note(UNSEEN);

    return null;
  };

  const judgeLying = async (): Promise<string | null> => {
    const beside = await meddler.files();
    const since = meddler.events.slice(judged);

    judged = meddler.events.length;

    for (const event of since) {
      const lost = lostLying(event, beside);

      if (lost !== null) {
        return lost;
      }
    }

    return null;
  };

  const isSheetOfX = (event: Event, sheetNow: Sheet | null): sheetNow is Sheet =>
    event.op === 'writeText' && sheetNow?.id === SCHEMA_X.id && sheetNow.layout !== undefined;

  /** With the autosave off a sheet goes to the disk only when the user asked for it. */
  const judgeSheetWrite = (event: Event, kind?: Kind): string | null => {
    const sheetNow = json<Sheet>(event.after);

    if (!isSheetOfX(event, sheetNow)) {
      return null;
    }

    const isSilent = !autosave && !isSaving && kind !== 'rename X';

    if (isSilent && !asked.has(sheetOf(sheetNow))) {
      if (!bringsBack(event)) {
        return 'an unsaved sheet was written unasked';
      }

      note('let: the sheet was edited inside the pass that brings X back');
    }

    asked.add(sheetOf(sheetNow));

    return null;
  };

  /** `index`: the place of the write among all the events. */
  const judgeListing = (event: Event, index: number): string | null => {
    const now = entriesIn(event.after).find((listed) => listed.id === SCHEMA_X.id);

    if (now === undefined || !returns().includes(event)) {
      return null;
    }

    // rule (e): X does not come to project.json without its file; what went after the last look is not seen
    const sheetFile = room.path(now.file);
    const upto = meddler.events.slice(0, index);
    const there = upto.findLast((other) => other.path === sheetFile);
    const sheet = there === undefined ? first.schemaText : there.after;

    // a file that cannot be read is taken for one that is there
    if (sheet === null && there?.who === 'window' && !there.hasFailed) {
      return 'X is in project.json without x.json';
    }

    note('X came back');

    return null;
  };

  const sightsBefore = (event: Event) => {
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
        other.path === event.path &&
        other.op.startsWith('read') &&
        isLookBetween(other, pass, event.at),
    );

    return { put, looks };
  };

  const judgeChange = (
    event: Event,
    { owner, isNewer, isContractsPath, isSettled, files }: Change,
  ) => {
    if (owner === SCHEMA_Z.id || isNewer) {
      return `${isNewer ? 'a newer file' : 'the file of Z'} was changed`;
    }

    if (owner === SCHEMA_X.id && !isSettled) {
      // the edited contracts of X replace the ones of X
      return null;
    }

    // the same document in other bytes: nothing of it is lost
    const after = json<object>(event.after);

    if (isContractsPath && after !== null && flat(after) === flat(json(event.before))) {
      note('let: the same contracts in other bytes');

      return null;
    }

    if (!isCopied(files, event.before)) {
      return `${event.path} of ${owner} is lost`;
    }

    note('copied');

    return null;
  };

  const ownerOf = (content: string | null, isContractsPath: boolean) =>
    isContractsPath ? json<Doc>(content)?.schemaId : json<Sheet>(content)?.id;

  const judgeForeign = (event: Event, { kind, isSettled, files }: Judging): string | null => {
    if (event.path.endsWith('.bak.json')) {
      return 'a copy was changed';
    }

    const isContractsPath = event.path.endsWith('.contracts.json');
    const owner = ownerOf(event.before, isContractsPath);
    const isNewer = json<{ formatVersion: number }>(event.before)?.formatVersion === 99;

    // the user deleted X here: its files go, and so does one of no schema that the deletion knows
    if (kind === 'delete X' && event.op === 'remove') {
      return null;
    }

    const { put, looks } = sightsBefore(event);
    const isLooked = looks.some((other) => other.at > put.at);

    // nobody edited the contracts here, so the file is read before it is written
    if (!isLooked) {
      const isUnseen = isContractsPath && looks.length === 0;

      if (isSettled && isUnseen) {
        return 'contracts nobody changed were written unseen';
      }

      // put there after the look, or edited contracts over a file that came before the first save: neither can be seen
      note('limit: not seen');

      return null;
    }

    return judgeChange(event, { owner, isNewer, isContractsPath, isSettled, files });
  };

  const judgeEvent = (event: Event, index: number, judging: Judging): string | null => {
    const isDone = event.who === 'window' && !event.hasFailed && /^(write|remove)/.test(event.op);

    if (!isDone) {
      return null;
    }

    const unasked = judgeSheetWrite(event, judging.kind);

    if (unasked !== null) {
      return unasked;
    }

    if (event.path === manifest) {
      return judgeListing(event, index);
    }

    if (event.path === room.path(OF_SCHEMA_Z[1])) {
      return 'the contracts of Z were written';
    }

    const isForeignLost =
      event.before !== null && event.before !== event.after && foreign.has(event.before);

    return isForeignLost ? judgeForeign(event, judging) : null;
  };

  const judgeTwin = (made: Event[], { event, i }: Echo): string | null => {
    const twins = made.slice(0, i).filter((other) => other.after === event.after);

    if (twins.length === 0) {
      return null;
    }

    const prior = meddler.events.findLast(
      (other) => other.who === 'window' && other.op !== 'list' && other.at < event.at,
    );
    const isUnread = prior?.op === 'readBytes' && prior.hasFailed;

    if (!isUnread || !twins.some((other) => other.path === prior.path)) {
      return 'two copies of the same bytes';
    }

    note('let: the earlier copy could not be read');

    return null;
  };

  const judgeCopies = (files: Map<string, string>): string | null => {
    const copies = [...files]
      .filter(([file]) => file.endsWith('.bak.json'))
      .map(([, content]) => content);
    const theirs = copies.filter((content) => foreign.has(content));

    if (new Set(theirs).size === theirs.length) {
      return null;
    }

    // a second copy is let through only when the last thing the window did before writing it, folder listing aside,
    // was a refused read of an earlier copy of the same bytes: it could not know them
    const made = meddler.events.filter((event) => {
      const isWritten = event.who === 'window' && event.op === 'writeBytes' && !event.hasFailed;
      const isForeignCopy = event.path.endsWith('.bak.json') && foreign.has(event.after!);

      return isWritten && isForeignCopy && files.has(event.path);
    });

    if (made.length !== theirs.length) {
      return 'two copies of the same bytes';
    }

    for (const [i, event] of made.entries()) {
      const twin = judgeTwin(made, { event, i });

      if (twin !== null) {
        return twin;
      }
    }

    return null;
  };

  /** What one action did to files that are not its own, and how much it did. */
  const judgeEvents = async (
    from: number,
    isSettled: boolean,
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
      const wrong = judgeEvent(event, from + i, { kind, isSettled, files });

      if (wrong !== null) {
        return wrong;
      }
    }

    const twins = judgeCopies(files);

    if (twins !== null) {
      return twins;
    }

    const nowOfOther = await room.get(OF_SCHEMA_Z[1]);

    if (nowOfOther !== ofSchemaZ) {
      return 'the contracts of Z changed';
    }

    return null;
  };

  const isWriteOfX = (event: Event) => {
    const isRename = renames.has(event) && !event.path.endsWith('.contracts.json');
    const ids = [json<Sheet>(event.after)?.id, json<Doc>(event.after)?.schemaId];

    return !isRename && event.path !== manifest && ids.includes(SCHEMA_X.id);
  };

  /** The record went after that save: what lay beside the sheet and stayed is remembered all the same. */
  const rememberLeft = async (doc: ReturnType<typeof docOf>) => {
    const [windowSheetPath, windowContractsFile] = [
      room.path(windowFile()),
      room.path(contractsFileOf(windowFile())),
    ];
    const lies = (await meddler.files()).get(windowContractsFile);
    const isSame = bare !== null && bare.contracts === stage.editor().contractsRevision;

    const isOwnThere = isSame && json<Doc>(lies)?.schemaId === SCHEMA_X.id;

    if (doc === null || !isOwnThere || !foundSheet(windowSheetPath)) {
      return;
    }

    if (changes(windowContractsFile)?.who === 'outside' && flat(json(lies)) !== flat(doc)) {
      note('let: what lay there stays, the record is gone since');
      left = { there: lies!, doc: flat(doc) };
    }
  };

  const judgeGivenUp = async (outside: number): Promise<string | null> => {
    const ofX = meddler.events.findLast((event) => {
      const isWritten = event.who === 'window' && event.op === 'writeText' && !event.hasFailed;

      return isWritten && isWriteOfX(event);
    });

    if (ofX === undefined || ofX.at < outside) {
      return null;
    }

    const isBack = meddler.events.some(
      (event) => event.at > givenUpAt && isManifestCall(event, 'writeText') && hasX(event.after),
    );

    if (ofX.at > givenUpAt || isBack) {
      return 'saved, X is not in the project';
    }

    const there = json<Sheet>(await room.get(windowFile()).catch(() => null));

    if (there?.id !== SCHEMA_X.id || sheetOf(there) !== inWindow()) {
      return 'saved, X was given up, and the sheet on the disk is not of the window';
    }

    note('saved, X was given up');

    return null;
  };

  const isOtherSheet = (there: Sheet | null) => {
    const { schema } = stage.editor();

    return (
      there?.edges[0]!.from.node !== schema.edges[0]!.from.node ||
      there?.layout.nodes.n_1.x !== schema.layout.nodes.n_1!.x
    );
  };

  const isLeftAsIs = ({ doc, lies, put }: Beside) => {
    // as that save left it, until the contracts are edited or written
    const isOutside = doc !== null && put?.who === 'outside';

    if (!isOutside || left === null) {
      return false;
    }

    return left.there === lies && left.doc === flat(doc);
  };

  const judgeBegunOver = (
    { doc, lies, put }: Beside,
    { sheetFile, began }: Begun,
  ): string | null => {
    // the sheet is of this save, and these contracts lay there when it began
    const isLaidBefore = meddler.events.indexOf(put as Event) < began.from;
    const hasWritten = meddler.events.slice(began.from).some(wroteSheet(sheetFile));

    const isOfThisSave = unedited() && isLaidBefore && hasWritten;

    if (isOfThisSave && flat(json(lies)) !== flat(doc)) {
      return 'saved, other contracts lie beside the sheet of this save';
    }

    return 'go on';
  };

  /** `go on`: nothing is decided by what lies there. */
  const judgeLaid = ({ doc, lies, put }: Beside, sheetFile: string): string | null => {
    const isOfX = json<Doc>(lies)?.schemaId === SCHEMA_X.id;

    if (!isOfX || bare === null || put === undefined) {
      return 'go on';
    }

    const isAsAsked = bare.contracts === stage.editor().contractsRevision;

    if (isAsAsked && foundSheet(sheetFile)) {
      if (flat(json(lies)) === flat(doc)) {
        return null;
      }

      note('saved, what lay there stays');
      left = { there: lies ?? '', doc: flat(doc) };

      return null;
    }

    return judgeBegunOver({ doc, lies, put }, { sheetFile, began: bare });
  };

  const judgeWritten = (
    { doc, lies }: Beside,
    { path, outside, isCameBack }: Written,
  ): string | null => {
    const isBlind = meddler.events.some(
      (event) => event.hasFailed && event.path === path && event.at > outside,
    );

    if (flat(json(lies)) !== flat(doc) && !isBlind) {
      return 'saved, the contracts on the disk are others';
    }

    note(isCameBack ? 'saved, X came back' : 'saved');

    return null;
  };

  const wasRefused = (ours: Event[], { doc, wrote }: Refusal) => {
    // the write was refused over contracts of another schema or of a newer format, and "Undo" brought the window back
    // to what it had written: it says "saved" and has written no contracts since
    const look = json<Doc & { formatVersion: number }>(
      ours.findLast((event) => event.op === 'readBytes' && event.at > wrote)?.after,
    );
    const isRefused = look?.schemaId === SCHEMA_Z.id || look?.formatVersion === 99;
    const written = ours.findLast((event) => event.op === 'writeText')?.after;

    return isRefused && flat(json(written)) === flat(doc);
  };

  const lastWrite = (ours: Event[]) => ours.findLast((event) => event.op === 'writeText')?.at ?? 0;

  /** Put right after the window wrote the file, in the same action. */
  const isRacedPut = (put: Event | undefined, wrote: number) => {
    if (put?.who !== 'outside' || wrote <= 0 || put.at <= wrote) {
      return false;
    }

    return !starts.some((at) => at >= wrote && at < put.at);
  };

  const isPutAfter = (put: Event | undefined, { back, ours }: { back: number; ours: Event[] }) =>
    (put?.at ?? 0) >= Math.max(back, last(ours)?.at ?? 0);

  const judgeOthers = ({ doc, put }: Beside, { path, back }: Others): string | null => {
    const ours = meddler.events.filter(
      (event) => event.who === 'window' && event.path === path && !event.hasFailed,
    );
    const wrote = lastWrite(ours);

    if (isRacedPut(put, wrote) || isPutAfter(put, { back, ours })) {
      return null;
    }

    if (!wasRefused(ours, { doc, wrote })) {
      return 'saved, the contracts of the window are not beside X';
    }

    note(REFUSED);

    return null;
  };

  /** The window wrote the file last, or X came back after all the other program did. */
  const judgeOwnLast = (beside: Beside, { path, outside, back, unseen }: Seen): string | null => {
    const isCameBack = back > outside;
    const isOwnLast = changes(path)?.who === 'window' || (isCameBack && !unseen(path));

    if (beside.doc === null || !isOwnLast) {
      return null;
    }

    return judgeWritten(beside, { path, outside, isCameBack });
  };

  const judgeContracts = (beside: Beside, seen: Seen): string | null => {
    const { doc, put } = beside;
    const { files, sheetFile, path, back } = seen;

    if (isLeftAsIs(beside)) {
      return null;
    }

    const isOfBare = bare !== null && put?.who === 'outside';
    const laid = doc !== null && isOfBare ? judgeLaid(beside, sheetFile) : 'go on';

    if (laid !== 'go on') {
      return laid;
    }

    const wrong = judgeOwnLast(beside, seen);

    if (wrong !== null) {
      return wrong;
    }

    // "saved" means the contracts of the window lie beside X, unless another program put a file there after all the
    // window did with it, or right after its write, in the gap before the write of project.json
    if (doc === null) {
      return null;
    }

    if (flat(json(files.get(path))) !== flat(doc)) {
      return judgeOthers(beside, { path, back });
    }

    note('saved, the contracts lie beside X');

    return null;
  };

  /** Rule (a): the window says "saved". */
  const judgeSaved = async (doc: ReturnType<typeof docOf>): Promise<string | null> => {
    const outside = meddler.events.findLast((event) => event.who === 'outside')?.at ?? 0;
    const entry = (await room.entries()).find((listedEntry) => listedEntry.id === SCHEMA_X.id);

    if (entry === undefined) {
      await rememberLeft(doc);

      return judgeGivenUp(outside);
    }

    return judgeEntry(doc, { outside, entry });
  };

  /** Put there between the last look at the file and the write of project.json, or that look failed: unseen. */
  const isUnseenAt = (path: string, back: number) => {
    const look = meddler.events.findLast(
      (event) => event.path === path && event.op !== 'exists' && event.at < back,
    );

    return look !== undefined && (look.who === 'outside' || look.hasFailed);
  };

  const isOwnSheet = (sheetFile: string) => !hasTheirSheet && changes(sheetFile)?.who === 'window';

  const judgeEntry = async (
    doc: ReturnType<typeof docOf>,
    { outside, entry }: { outside: number; entry: RawEntry },
  ): Promise<string | null> => {
    const [sheetFile, windowContractsPath] = [
      room.path(entry.file),
      room.path(contractsFileOf(entry.file)),
    ];
    const back = last(returns())?.at ?? 0;
    const files = await meddler.files();
    const sheet = json<Sheet>(files.get(sheetFile));
    const unseen = (path: string) => isUnseenAt(path, back);

    const isBackBare = back > outside && sheet?.id !== SCHEMA_X.id;

    if (isBackBare && !unseen(sheetFile)) {
      return 'saved, X came back without its schema';
    }

    if (isOwnSheet(sheetFile) && isOtherSheet(sheet)) {
      return 'saved, the sheet on the disk is another';
    }

    const lies = files.get(windowContractsPath);
    const put = changes(windowContractsPath);
    const path = windowContractsPath;

    return judgeContracts({ doc, lies, put }, { files, sheetFile, path, outside, back, unseen });
  };

  /**
   * The loaded pair was a half already: another program turned one file. Both ends change sides together all the same,
   * so a half of a reversal of this window looks like a whole pair.
   */
  let isHalfLoaded = false;
  const isHalf = (sheet: Sheet, doc: Doc) =>
    (sheet.edges[0]!.from.node !== 'n_1') !== (doc.edges.e_1?.[0]?.responsibility.from !== 'A');
  /** Another program has had the last word on one of the two files. */
  const isTheirs = (sheetFile: string, contractsPath: string) => {
    const isSheetTheirs = hasTheirSheet || changes(sheetFile)?.who === 'outside';

    return isSheetTheirs || changes(contractsPath)?.who === 'outside';
  };

  /** Rule (b): after "Don't save" the disk has no half of a reversal that this window wrote. */
  const judgeLeft = async (): Promise<string | null> => {
    const file = windowFile();
    const [sheetFile, windowContractsPath] = [room.path(file), room.path(contractsFileOf(file))];

    if (isTheirs(sheetFile, windowContractsPath)) {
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

    if (isHalfLoaded && isHalf(sheet, doc)) {
      note('let: the pair was a half when it was loaded');

      return null;
    }

    note('left with a whole pair');

    return isHalf(sheet, doc) === isHalfLoaded
      ? null
      : 'left, and a half of the reversal is on the disk';
  };

  const waitQuestion = async (out: () => boolean) => {
    const isBusy = () => stage.session.getSnapshot().isBusy;

    for (let index = 0; index < 2000; index += 1) {
      if (out() || stage.question() !== null || !isBusy()) {
        return;
      }

      await vi.advanceTimersByTimeAsync(5);
    }
  };

  /** Who took the entry out last: a window that drops it itself is not forgiven. */
  const noteDiscard = async () => {
    const taken = meddler.events.findLast(
      (event) => event.path === manifest && hasX(event.before) && !hasX(event.after),
    );

    if (taken?.who !== 'outside') {
      isLacking = false;

      return;
    }

    isLacking = !(await room.entries()).some((listedEntry) => listedEntry.id === SCHEMA_X.id);
  };

  const giveAnswer = async (step: Step) => {
    if (step.answer === 'discard') {
      if (!stage.open().persistence.hasSettledContracts()) {
        hasGivenUp = true;
      }

      await noteDiscard();
    }

    if (step.answer === 'save') {
      isSaving = true;
    }

    stage.session.answerLeave(step.answer);
  };

  const answered = async (step: Step, out: () => boolean): Promise<'out' | 'stays' | string> => {
    for (let i = 0; i < 4; i += 1) {
      await wait(new Promise<void>((resolve) => setTimeout(resolve, 20)));
      await waitQuestion(out);

      if (out()) {
        return 'out';
      }

      const question = stage.question();

      // refused with a notice: a save or a load failed
      if (question === null) {
        return stage.session.getSnapshot().isBusy ? 'the way out hangs' : 'stays';
      }

      const isClosed = question.hasHalfSavedLink === true;

      if (isClosed) {
        note('"Don’t save" is closed');
      }

      if (i > 0 || (isClosed && step.answer === 'discard')) {
        stage.session.answerLeave('cancel');
        await vi.advanceTimersByTimeAsync(20);

        return 'stays';
      }

      await giveAnswer(step);
    }

    return 'stays';
  };

  const isRacedAt = (entry: RawEntry, at: number) => {
    // changed right at the write of project.json that brings X back: no call of the window lies between
    const windowContractsPath = room.path(contractsFileOf(entry.file));
    const calls = meddler.events.filter((event) => event.who === 'window' && event.at < at);
    const seen = last(calls)?.at ?? 0;

    return meddler.events.some((event) => {
      const isBetween = event.at > seen && event.at < at;

      return event.who === 'outside' && event.path === windowContractsPath && isBetween;
    });
  };

  const judgeCameBack = async (turn: Turn, { entry, at }: CameBack): Promise<string | null> => {
    const { label, doc, isPressed } = turn;
    const there = json(await room.get(contractsFileOf(entry.file)).catch(() => null));
    const sheetFile = room.path(entry.file);
    // refused before, that save goes on here: over the sheet of X what lies there stays
    const isLaidByOther = changes(room.path(contractsFileOf(entry.file)))?.who === 'outside';
    const isStaying = isPressed && isLaidByOther && foundSheet(sheetFile, { isStillNeeded: true });

    if (isStaying) {
      note('created, what lay there stays');
    } else if (flat(there) === flat(doc)) {
      note('created, X came back whole');
    } else if (isRacedAt(entry, at)) {
      note('let: the contracts were changed right at the write of project.json');
    } else {
      return `${label}: X came back without its contracts, and is closed`;
    }

    return null;
  };

  /** X came back with this action, after all the other program did. */
  const isSeenBack = (at: number, from: number) => {
    const outsideAt = meddler.events.findLast((event) => event.who === 'outside')?.at ?? 0;

    return at > outsideAt && at >= (meddler.events[from]?.at ?? Infinity);
  };

  const judgeCreated = async (turn: Turn): Promise<string | null> => {
    const { from, isSettled, doc } = turn;
    // K-8: X is not on the screen any more, so what came back with this action has its contracts
    const entry = (await room.entries()).find((listedEntry) => listedEntry.id === SCHEMA_X.id);
    const at = last(returns())?.at ?? 0;

    if (hasGivenUp) {
      note('created, the contracts were given up');

      return null;
    }

    const isWhole = isSettled && doc !== null;

    if (entry && isWhole && isSeenBack(at, from)) {
      return judgeCameBack(turn, { entry, at });
    }

    return null;
  };

  const create = async (turn: Turn): Promise<string | null> => {
    const { step, i, label, session } = turn;
    let isMade = false;
    const making = stage.session.create(`n${i}`).then(() => {
      isMade = true;

      return isMade;
    });
    const how = await answered(step, () => isMade);

    await wait(making);

    if (!['out', 'stays'].includes(how)) {
      return `${label}: ${how}`;
    }

    if (stage.open() === session) {
      return null;
    }

    turn.isEnded = true;
    note('created, and it opened');

    return judgeCreated(turn);
  };

  const readAgain = async (turn: Turn): Promise<string | null> => {
    const { from, isSettled, step } = turn;

    if (stage.open().schemaId !== SCHEMA_X.id) {
      turn.isOver = true;

      return judgeEvents(from, isSettled, step.kind);
    }

    await stage.open().contracts.enter();

    if (docOf(stage) === null) {
      turn.isOver = true;

      return judgeEvents(from, isSettled, step.kind);
    }

    // the window has now what the disk had
    hasTheirSheet = true;
    isHalfLoaded = isHalf(
      stage.editor().schema as unknown as Sheet,
      docOf(stage) as unknown as Doc,
    );

    return null;
  };

  const toOtherAndBack = async (turn: Turn): Promise<string | null> => {
    const { step, label } = turn;

    stage.session.select(SCHEMA_Z.id);
    const how = await answered(step, () => stage.open().schemaId === SCHEMA_Z.id);

    if (!['out', 'stays'].includes(how)) {
      return `${label}: ${how}`;
    }

    if (how === 'stays') {
      return null;
    }

    if (isLacking) {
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

    return readAgain(turn);
  };

  const leave = async (turn: Turn): Promise<string | null> => {
    const { step, label } = turn;

    stage.session.leave();
    const how = await answered(step, () => stage.onLeave.mock.calls.length > 0);

    if (!['out', 'stays'].includes(how)) {
      return `${label}: ${how}`;
    }

    turn.isEnded = how === 'out';

    return null;
  };

  const closeWindow = async (turn: Turn): Promise<string | null> => {
    const { step, label } = turn;
    const { guard, close } = guardOf(stage, { isAutosaveOn: autosave });
    const closing = close();
    let isDone = false;
    let asked = 0;

    void closing.done.then(() => {
      isDone = true;
    });

    for (let index = 0; index < 2000 && !isDone; index += 1) {
      await vi.advanceTimersByTimeAsync(5);
      const state = guard.getState();

      if (!state.open || state.isBusy) {
        continue;
      }

      const isClosed = state.hasHalfSavedLink === true;

      asked += 1;
      guard.answer(asked > 1 || (isClosed && step.answer === 'discard') ? 'cancel' : step.answer);
    }

    if (!isDone) {
      return `${label}: the window does not close`;
    }

    turn.isEnded = !closing.stopped();

    return null;
  };

  const save = async ({ label }: Turn) => {
    const isEnded = await wait(saveAsked());

    return isEnded ? null : `${label}: the save does not end`;
  };

  const ending = async (label: string, action: Promise<unknown>) => {
    const isEnded = await wait(action);

    return isEnded ? null : `${label}: does not end`;
  };

  const renameX = ({ label, i }: Turn) => ending(label, stage.session.rename(SCHEMA_X.id, `n${i}`));
  const renameOther = ({ label, i }: Turn) =>
    ending(label, stage.session.rename(SCHEMA_Z.id, `n${i}`));
  const deleteSpare = ({ label }: Turn) => ending(label, stage.session.remove(SCHEMA_D.id));

  const deleteX = async (turn: Turn) => {
    const wrong = await ending(turn.label, stage.session.remove(SCHEMA_X.id));

    turn.isGone = wrong === null && stage.open() !== turn.session;

    return wrong;
  };

  const actions: Record<Kind, (turn: Turn) => Promise<string | null> | void> = {
    sheet: ({ i }) => {
      stage.move(100 + i);
    },
    field: () => {
      title += 1;
      stage.retitle(`t${title}`);
    },
    reverse: () => {
      stage.reverse();
    },
    undo: () => {
      stage.editor().undo();
    },
    redo: () => {
      stage.editor().redo();
    },
    save,
    'rename X': renameX,
    'rename Z': renameOther,
    'delete D': deleteSpare,
    'delete X': deleteX,
    create,
    'to Z and back': toOtherAndBack,
    leave,
    close: closeWindow,
  };

  const prepare = async (step: Step, i: number): Promise<Turn> => {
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
    const isSettledBefore = stage.open().persistence.hasSettledContracts();
    const isEditingContracts = ['field', 'reverse', 'undo', 'redo'].includes(step.kind);
    const isSettled =
      isSettledBefore &&
      !isEditingContracts &&
      hands.every(({ act: what }) => what === 'sheet' || what === 'save');

    hasGivenUp = false;
    isLacking = false;
    const isClosingSaved = step.kind === 'close' && step.answer === 'save';

    isSaving = step.kind === 'save' || isClosingSaved;

    if (!stage.editor().hasUnsavedSchema) {
      asked.add(inWindow());
    }

    const session = stage.open();
    const isPressed = bare !== null && unedited();

    meddler.arm(
      [
        ...step.mid.map(({ callNumber: at, act: what }) => [at, () => act(what)] as const),
        ...hands.map(({ callNumber: at, act: what }) => [at, async () => hand(what)] as const),
      ] as never,
      step.failures,
    );

    return {
      step,
      i,
      label,
      from,
      doc,
      isSettled,
      session,
      isPressed,
      isEnded: false,
      isGone: false,
    };
  };

  const judgeRemoved = async ({ label, from, isSettled, step }: Turn): Promise<string | null> => {
    const isOutside = meddler.events.slice(from).some((event) => event.who === 'outside');

    const fileBefore = isOutside ? undefined : await room.fileOf(SCHEMA_X.id);

    if (fileBefore !== undefined) {
      return `${label}: X is in the project`;
    }

    await vi.advanceTimersByTimeAsync(2500);

    const fileAfter = isOutside ? undefined : await room.fileOf(SCHEMA_X.id);

    if (fileAfter !== undefined) {
      return `${label}: X came back`;
    }

    note('X removed here');

    return judgeEvents(from, isSettled, step.kind);
  };

  const markByEvents = (file: string, { from, step }: Turn) => {
    for (const event of meddler.events.slice(from)) {
      if (event.path !== file) {
        continue;
      }

      if (event.who === 'outside') {
        hasTheirSheet = true;
      } else if (event.op === 'writeText' && !event.hasFailed && step.kind !== 'rename X') {
        hasTheirSheet = false;
      }
    }
  };

  const markReplaced = (file: string, { from, step }: Turn) => {
    const before = meddler.events.slice(0, from).filter((event) => event.path === file);

    if (step.between === undefined || last(before)?.who !== 'outside') {
      return;
    }

    const isOver = meddler.events.slice(from).some((event) => {
      const isWrite = event.who === 'window' && event.op === 'writeText' && !event.hasFailed;

      return isWrite && event.path === file;
    });

    if (!isOver || step.kind === 'rename X') {
      hasTheirSheet = true;
    }
  };

  const judgeStatus = async ({ label }: Turn): Promise<string | null> => {
    note(stage.status());
    const { hasUnsavedContracts: isContractsDirty } = stage.editor();

    const isUneditedDoc = docOf(stage) !== null && !isContractsDirty;

    if (isUneditedDoc && !stage.open().persistence.hasSettledContracts()) {
      note('unedited contracts wait');
    }

    if (stage.status() === 'saving') {
      return `${label}: still saving`;
    }

    if (stage.status() !== 'saved') {
      return null;
    }

    const why = await judgeSaved(docOf(stage));

    bare = null;

    return why === null ? null : `${label}: ${why}`;
  };

  const judgeAfter = async (turn: Turn): Promise<string | null> => {
    const { step, label, from, isSettled } = turn;

    if (!turn.isEnded) {
      await rest();
    }

    if (step.kind === 'rename X') {
      for (const event of meddler.events.slice(from)) {
        renames.add(event);
      }
    }

    const file = room.path(windowFile());

    markByEvents(file, turn);
    markReplaced(file, turn);
    const wrong = await judgeEvents(from, isSettled, step.kind);

    if (wrong !== null) {
      return `${label}: ${wrong}`;
    }

    if (!turn.isEnded) {
      return judgeStatus(turn);
    }

    turn.isOver = true;

    if (step.answer !== 'discard' || step.kind === 'create') {
      return null;
    }

    const half = await judgeLeft();

    return half === null ? null : `${label}: ${half}`;
  };

  const clearTheWay = async () => {
    // the entry of X over the file of Y: Y came right before the write of project.json
    const sheetFile = (await room.entries()).find(
      (listedEntry) => listedEntry.id === SCHEMA_X.id,
    )?.file;

    if (sheetFile !== undefined) {
      const there = json<Sheet>(await room.get(sheetFile).catch(() => null));

      if (there?.id !== SCHEMA_X.id) {
        await meddler.outside(() => erase(sheetFile));
      }
    }

    const windowContractsPath = contractsFileOf(windowFile());

    const isThere = await room.has(windowContractsPath);

    if (isThere) {
      const there = await room.get(windowContractsPath);
      const doc = json<Doc & { formatVersion: number }>(there);

      if (doc?.schemaId === SCHEMA_Z.id || doc?.formatVersion === 99) {
        await meddler.outside(() => room.remove(windowContractsPath));
      }
    }
  };

  const judgeEnd = async (): Promise<string | null> => {
    hasTheirSheet = false;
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
  };

  // nobody is in the way any more: one save, and everything is there
  const finish = async (): Promise<string | null> => {
    meddler.arm([], []);
    await clearTheWay();
    stage.retitle('last');
    stage.move(7777);
    const isEnded = await wait(stage.save());

    if (!isEnded) {
      return 'the end: the save does not end';
    }

    if (stage.status() !== 'saved') {
      return `the end: ${stage.status()}, ${stage.error()?.code}`;
    }

    return judgeEnd();
  };

  for (const [i, step] of steps.entries()) {
    const turn = await prepare(step, i);
    const stopped = await actions[step.kind](turn);

    if (turn.isOver) {
      return stopped ?? null;
    }

    if (stopped) {
      return stopped;
    }

    if (turn.isGone) {
      return judgeRemoved(turn);
    }

    const wrong = await judgeAfter(turn);

    if (turn.isOver || wrong !== null) {
      return wrong;
    }
  }

  return finish();
}

function withoutFailures(best: Step[], { step, i }: Cut): Step[][] {
  return step.failures.length ? [best.with(i, { ...step, failures: [] })] : [];
}

function withoutBetween(best: Step[], { step, i }: Cut): Step[][] {
  return step.between ? [best.with(i, { ...step, between: undefined })] : [];
}

/** The same failure with as few steps and as little done to them as can be. */
async function shorten(steps: Step[], autosave: boolean, isLying: boolean) {
  let best = steps;
  let why = (await run(best, { autosave, isLying }, {}))!;

  for (let isChanged = true; isChanged;) {
    isChanged = false;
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
      ...withoutFailures(best, { step, i }),
      ...withoutBetween(best, { step, i }),
    ]);

    for (const shorter of tries) {
      const again = await run(shorter, { autosave, isLying }, {});

      if (again === null) {
        continue;
      }

      [best, why, isChanged] = [shorter, again, true];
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
/** "saved" over the file that a write was refused for, at the most in 400 runs */
const REFUSED = 'let: "Undo" after a refused write says "saved"';
const REFUSED_AT_MOST = 2;
/** the file with that edge came after the last read of an entry or of a write, so the window never saw it */
const UNSEEN = 'limit: a lying edge, not seen';
const UNSEEN_AT_MOST = 16;

/** Every run of the seed, in the order of the generators; the failed ones, shortened. */
async function playAll({ isMeanwhile, isLying }: Plan, counts: Counts) {
  const random = mulberry32(SEED);
  const randomHands = mulberry32(SEED + 1);
  const randomScenes = mulberry32(SEED + 2);
  const failed: string[] = [];
  const most = process.env.ACC_ALL ? 40 : 1;

  for (let i = 0; i < RUNS + SCENES && failed.length < most; i += 1) {
    const steps = Array.from({ length: 9 }, () => draw(random));
    const autosave = random() < 0.4;

    if (isMeanwhile) {
      for (const step of steps) {
        step.hands = drawHands(randomHands);
      }
    }

    // near the start: a run may end with any way out
    if (i >= RUNS) {
      steps.splice(Math.floor(randomScenes() * 2), 0, ...drawScene(randomScenes));
    }

    if (ONLY !== undefined && !ONLY.includes(i)) {
      continue;
    }

    const why = await run(steps, { autosave, isLying }, counts);

    if (why === null) {
      continue;
    }

    failed.push(`run ${i}: ${await shorten(steps, autosave, isLying)}`);
  }

  return failed;
}

interface Plan {
  isMeanwhile: boolean;
  isLying: boolean;
}

it.each([
  [false, false],
  [true, false],
  [false, true],
  [true, true],
])(
  `${RUNS} random runs keep every rule, the user acts meanwhile: %s, contracts of an edge the sheet lacks: %s`,
  async (isMeanwhile, isLying) => {
    const counts: Counts = {};
    const failed = await playAll({ isMeanwhile, isLying }, counts);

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

    for (const [key, least, rare] of isLying ? [...REACHED, ...REACHED_LYING] : REACHED) {
      expect(counts[key] ?? 0, key).toBeGreaterThanOrEqual(
        rare ? least : Math.floor((least * RUNS) / 400),
      );
    }
  },
  900_000,
);
