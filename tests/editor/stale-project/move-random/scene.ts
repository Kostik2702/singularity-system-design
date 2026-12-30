// @vitest-environment node
// The window over the disk, and what the other program may do to it.
import { vi } from 'vitest';
import { contractsFileOf } from '@/storage/projects';
import {
  SCHEMA_D,
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  schemaOf,
  toJsonText,
} from '@tests/storage/stale-project/support';
import { Meddler } from '@tests/storage/stale-project/meddler';
import type { Event } from '@tests/storage/stale-project/meddler';
import { CONTRACTS_PATH_X, edited } from '@tests/editor/stale-project/stage';
import type { Stage } from '@tests/editor/stale-project/stage';
import { OF_SCHEMA_Z, mine } from '@tests/editor/stale-project/move';
import { type Counts } from './counts';
import { json, withLying } from './documents';
import type { Outside, Step } from './draw';
import type { Sheet, Setting, Scene } from './shapes';

export interface Input extends Setting {
  steps: readonly Step[];
  counts: Counts;
}

export async function createScene(input: Input) {
  const { autosave, counts, isLying } = input;

  const note = (key: string) => {
    counts[key] = (counts[key] ?? 0) + 1;

    return counts[key];
  };

  vi.useFakeTimers();
  const meddler = {} as { now: Meddler };
  const stage: Stage = await edited({
    autosave,
    seeds: [SCHEMA_X, SCHEMA_Z, SCHEMA_D],
    wrap: (tap, world) => {
      if (isLying) {
        void world
          .get(CONTRACTS_PATH_X)
          .then((contracts) => world.put(CONTRACTS_PATH_X, withLying(contracts, 'load')));
      }

      meddler.now = new Meddler(tap, world.dir);

      return meddler.now;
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
  const count = { now: 0 };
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
    await put(sheetFile, toJsonText(schemaOf(`sch_y${count.now}`, 'x')));
    await put(windowContractsPath, toJsonText(contractsOf(`sch_y${count.now}`)));

    return room.edit((list) => [...list, { id: `sch_y${count.now}`, file: sheetFile, name: 'x' }]);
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

    return put(windowContractsPath, mark(mine(`theirs ${count.now}`), `t${count.now}`));
  };

  const changeContracts = ({ windowContractsPath }: Scene) =>
    put(
      windowContractsPath,
      count.now % 2
        ? mark(mine(`theirs ${count.now}`), `t${count.now}`)
        : mine(`theirs ${count.now}`),
    );
  const putContracts = (content: () => string) => (scene: Scene) =>
    put(scene.windowContractsPath, content());
  const eraseSheet = ({ sheetFile }: Scene) => erase(sheetFile);
  const eraseContracts = ({ windowContractsPath }: Scene) => erase(windowContractsPath);
  const outsideActions: Record<Outside, (scene: Scene) => Promise<unknown>> = {
    'X goes with its files': goWithFiles,
    // The drop of the entry above is all of it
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
      toJsonText(contractsOf(SCHEMA_Z.id, `/z${count.now}`)),
    ),
    'the entry goes, C is of a gone schema': putContracts(() =>
      toJsonText(contractsOf('sch_gone', `/gone${count.now}`)),
    ),
    'the entry goes, C is newer': putContracts(() =>
      mine(`newer ${count.now}`, { formatVersion: 99 }),
    ),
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

    // The files of Y are its own: this program does not spoil them
    if (isTaken) {
      await dropX();

      return;
    }

    const isEntryDropped = what.startsWith('the entry goes') || what.startsWith('the entry and');

    if (isEntryDropped) {
      await dropX();
    }

    count.now += 1;
    await outsideActions[what]({ all, sheetFile, windowContractsPath });
  };

  /** The other program put another x.json there, and the window has not saved its sheet over it since. */
  const theirSheet = { isSet: false };
  /**
   * The events of the renames of X: a refused one leaves its file written and is told by a notice, not by the status.
   */
  const renames = new Set<Event>();
  const title = { now: 0 };
  /** "Don't save" was answered while the contracts were unsaved: X may stay on the disk without them. */
  const givenUp = {} as { isSet: boolean };
  /** The sheets that the disk may get with autosave off: those it had, and those the user asked to save. */
  const asked = new Set<string>();
  const sheetOf = (of: Sheet) => `${of.edges[0]!.from.node} ${of.layout.nodes.n_1.x}`;
  const inWindow = () => sheetOf(stage.editor().schema as unknown as Sheet);

  asked.add(inWindow()).add(sheetOf(json<Sheet>(first.schemaText)!));
  /**
   * A save asked for while X was gone and nothing of it was edited (the bar stood): the event it began with and the
   * revisions. It goes on, refused or not, until something is edited or a save has passed.
   */
  const bare: { now: { from: number; schema: number; contracts: number } | null } = { now: null };
  const left: { now: { there: string; doc: string } | null } = { now: null };
  /** The clock at the start of every step. */
  const starts: number[] = [];

  return {
    ...input,
    note,
    meddler,
    stage,
    room,
    manifest,
    ofSchemaZ,
    first,
    foreign,
    erase,
    windowFile,
    act,
    theirSheet,
    renames,
    title,
    givenUp,
    asked,
    sheetOf,
    inWindow,
    bare,
    left,
    starts,
  };
}

export type ScenePart = Awaited<ReturnType<typeof createScene>>;
