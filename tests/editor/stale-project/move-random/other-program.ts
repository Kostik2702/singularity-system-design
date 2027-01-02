// What the other program does to the disk in a step.
import { contractsFileOf } from '@/storage/projects';
import {
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  schemaOf,
  toJsonText,
} from '@tests/storage/stale-project/support';
import { mine } from '@tests/editor/stale-project/move';
import { note } from './counts';
import { json, mark } from './documents';
import type { Outside } from './draw';
import type { Run, Scene, Sheet } from './shapes';
import { windowFile } from './watch';

async function put({ foreign, room }: Run, file: string, content: string) {
  foreign.add(content);
  await room.put(file, content);
}

export async function erase({ room }: Run, file: string) {
  const isThere = await room.has(file);

  return isThere ? room.remove(file) : undefined;
}

function dropX({ room }: Run) {
  return room.edit((list) => list.filter((listedEntry) => listedEntry.id !== SCHEMA_X.id));
}

async function takePlace(run: Run, { sheetFile, windowContractsPath }: Scene) {
  await dropX(run);
  await put(run, sheetFile, toJsonText(schemaOf(`sch_y${run.outsideCount}`, 'x')));
  await put(run, windowContractsPath, toJsonText(contractsOf(`sch_y${run.outsideCount}`)));

  return run.room.edit((list) => [
    ...list,
    { id: `sch_y${run.outsideCount}`, file: sheetFile, name: 'x' },
  ]);
}

async function goWithFiles(run: Run, { sheetFile, windowContractsPath }: Scene) {
  await dropX(run);
  await erase(run, sheetFile);

  return erase(run, windowContractsPath);
}

async function listAgain({ room }: Run, { all, sheetFile }: Scene) {
  if (!all.some((listedEntry) => listedEntry.id === SCHEMA_X.id)) {
    await room.edit((list) => [...list, { id: SCHEMA_X.id, file: sheetFile, name: 'x' }]);
  }
}

async function returnWhole(run: Run, scene: Scene) {
  await run.room.put(scene.sheetFile, run.first.schemaText);
  await run.room.put(scene.windowContractsPath, run.first.contracts);

  return listAgain(run, scene);
}

async function returnOtherContracts(run: Run, { sheetFile, windowContractsPath }: Scene) {
  await run.room.put(sheetFile, run.first.schemaText);
  const theirs = mark(run, mine(`theirs ${run.outsideCount}`), `t${run.outsideCount}`);

  return put(run, windowContractsPath, theirs);
}

function changeContracts(run: Run, { windowContractsPath }: Scene) {
  return put(
    run,
    windowContractsPath,
    run.outsideCount % 2
      ? mark(run, mine(`theirs ${run.outsideCount}`), `t${run.outsideCount}`)
      : mine(`theirs ${run.outsideCount}`),
  );
}

async function putOtherSheet(run: Run, { sheetFile }: Scene) {
  note(run, 'S is of another schema');

  return put(run, sheetFile, toJsonText(schemaOf(`sch_s${run.outsideCount}`, 'x')));
}

async function putNewerSheet(run: Run, { sheetFile }: Scene) {
  note(run, 'S is newer');
  const sheet = { ...json<object>(run.first.schemaText), name: `newer ${run.outsideCount}` };

  return put(run, sheetFile, toJsonText({ ...sheet, formatVersion: 99 }));
}

/** A sheet of X from elsewhere, from git say: the window never had it. */
async function returnOtherSheet(run: Run, { sheetFile }: Scene) {
  note(run, 'S returns changed');
  const sheet = JSON.parse(run.first.schemaText) as Sheet;

  sheet.layout.nodes.n_1.x = 3000 + run.outsideCount;

  return run.room.put(sheetFile, toJsonText(sheet));
}

/** The sheet of X as another program writes it: a node moved and added, a field of its own. */
async function putForeignSheet(run: Run, { sheetFile }: Scene) {
  note(run, 'S is foreign');
  const sheet = JSON.parse(run.first.schemaText) as Sheet & { nodes: object[] };

  sheet.layout.nodes.n_1.x = 5000 + run.outsideCount;
  sheet.nodes.push({ id: `n_f${run.outsideCount}`, type: 'cache', name: 'theirs' });

  return run.room.put(sheetFile, toJsonText({ ...sheet, 'x-team': run.outsideCount }));
}

async function putGitMarks(run: Run, { sheetFile }: Scene) {
  note(run, 'S has marks of git');

  return run.room.put(
    sheetFile,
    `<<<<<<< HEAD\n{}\n=======\n${run.outsideCount}\n>>>>>>> theirs\n`,
  );
}

/** What lies there, or the first sheet, written by another program with no change of its own. */
async function rewrite({ room, first }: Run, sheetFile: string, change: (sheet: Sheet) => string) {
  const isThere = await room.has(sheetFile);
  const lying = json<Sheet>(isThere ? await room.get(sheetFile) : first.schemaText);

  if (lying?.id === SCHEMA_X.id) {
    await room.put(sheetFile, change(lying));
  }
}

async function putOtherIndents(run: Run, { sheetFile }: Scene) {
  note(run, 'S in other indents');

  return rewrite(run, sheetFile, (sheet) =>
    JSON.stringify(sheet, null, run.outsideCount % 2 ? 0 : 7),
  );
}

async function putOtherName(run: Run, { sheetFile }: Scene) {
  note(run, 'S has another name');

  return rewrite(run, sheetFile, (sheet) =>
    toJsonText({ ...sheet, name: `of the disk ${run.outsideCount}` }),
  );
}

function putContracts(content: (count: number) => string) {
  return (run: Run, scene: Scene) => put(run, scene.windowContractsPath, content(run.outsideCount));
}

function eraseSheet(run: Run, { sheetFile }: Scene) {
  return erase(run, sheetFile);
}

function eraseContracts(run: Run, { windowContractsPath }: Scene) {
  return erase(run, windowContractsPath);
}

const putContractsOfOther = putContracts((count) =>
  toJsonText(contractsOf(SCHEMA_Z.id, `/z${count}`)),
);
const putNewerContracts = putContracts((count) => mine(`newer ${count}`, { formatVersion: 99 }));

const OUTSIDE_ACTIONS: Record<Outside, (run: Run, scene: Scene) => Promise<unknown>> = {
  'X goes with its files': goWithFiles,
  // The drop of the entry above is all of it
  'the entry goes': () => Promise.resolve(),
  'the entry and S go': eraseSheet,
  'S goes': eraseSheet,
  'the entry and C go': eraseContracts,
  'C goes': eraseContracts,
  'the entry returns': listAgain,
  'X returns whole': returnWhole,
  'S returns': ({ room, first }, { sheetFile }) => room.put(sheetFile, first.schemaText),
  'S returns, C changes': returnOtherContracts,
  'C returns': ({ room, first }, { windowContractsPath }) =>
    room.put(windowContractsPath, first.contracts),
  'C changes': changeContracts,
  'the entry goes, C changes': changeContracts,
  'the entry goes, C is of Z': putContractsOfOther,
  'C is of Z': putContractsOfOther,
  'the entry goes, C is of a gone schema': putContracts((count) =>
    toJsonText(contractsOf('sch_gone', `/gone${count}`)),
  ),
  'the entry goes, C is newer': putNewerContracts,
  'C is newer': putNewerContracts,
  'Y takes the place': takePlace,
  'S is of another schema': putOtherSheet,
  'S is newer': putNewerSheet,
  'S returns changed': returnOtherSheet,
  'S is foreign': putForeignSheet,
  'S has marks of git': putGitMarks,
  'S in other indents': putOtherIndents,
  'S has another name': putOtherName,
};

export async function act(run: Run, what: Outside): Promise<void> {
  const all = await run.room.entries();
  const sheetFile =
    all.find((listedEntry) => listedEntry.id === SCHEMA_X.id)?.file ?? windowFile(run);
  const windowContractsPath = contractsFileOf(sheetFile);
  const isTaken = all.some(
    (listedEntry) => listedEntry.id !== SCHEMA_X.id && listedEntry.file === sheetFile,
  );

  // The files of Y are its own: this program does not spoil them
  if (isTaken) {
    await dropX(run);

    return;
  }

  const isEntryDropped = what.startsWith('the entry goes') || what.startsWith('the entry and');

  if (isEntryDropped) {
    await dropX(run);
  }

  run.outsideCount += 1;
  await OUTSIDE_ACTIONS[what](run, { all, sheetFile, windowContractsPath });
}
