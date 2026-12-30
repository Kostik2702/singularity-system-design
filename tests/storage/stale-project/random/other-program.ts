// @vitest-environment node
// The changes another program makes to the folder of the project during a random run.
import { contractsFileOf } from '@/storage/projects';
import type { FileTexts } from '@/storage/testing/file-texts';
import { FAR_FUTURE_DAY } from '@/storage/testing/clock';
import { schemaOf, toJsonText } from '@tests/storage/stale-project/support';
import type { RawEntry } from '@tests/storage/stale-project/support';
import {
  OUTSIDE,
  INSIDE,
  ROOT,
  type WindowKind,
  type Kind,
  type Action,
  newRoot,
  type Run,
} from './actions';
import { keysIn, entriesIn, filesOf } from './checks';

export function isOfAnotherProgram(kind: Kind): boolean {
  return [...OUTSIDE, ...INSIDE, ROOT].includes(kind as never);
}

/** One change of another program, with what the disk held before it. */
interface Outer {
  run: Run;
  action: Action;
  snap: FileTexts;
  entries: RawEntry[];
  /** One of the entries whose file is its own. */
  listedEntry: RawEntry | undefined;
}

type OuterChange = (outer: Outer) => Promise<boolean>;

async function put({ run }: Outer, file: string, content: string | undefined): Promise<void> {
  if (content !== undefined) {
    await run.world.put(file, content);
  }
}

async function drop({ run }: Outer, file: string): Promise<void> {
  const isThere = await run.world.has(file);

  if (isThere) {
    await run.world.remove(file);
  }
}

async function point({ run }: Outer, id: string, file: string): Promise<void> {
  await run.world.edit((all) => all.map((entry) => (entry.id === id ? { ...entry, file } : entry)));
}

function nextNumber({ run }: Outer): number {
  run.fresh += 1;

  return run.fresh;
}

/** A change of the listed entry; false when there is none. */
function onEntry(change: (outer: Outer, entry: RawEntry) => Promise<void>): OuterChange {
  return async (outer) => {
    if (outer.listedEntry === undefined) {
      return false;
    }

    await change(outer, outer.listedEntry);

    return true;
  };
}

async function changeRoot({ run, action, entries }: Outer): Promise<boolean> {
  run.theirs.root = newRoot(action);
  await run.world.put(
    'project.json',
    toJsonText({ ...run.theirs.root, updatedAt: FAR_FUTURE_DAY, schemas: entries }),
  );

  return true;
}

async function move(outer: Outer, entry: RawEntry): Promise<void> {
  const to = `schemas/moved${nextNumber(outer)}.json`;

  await put(outer, to, outer.snap[entry.file]);
  await put(outer, contractsFileOf(to), outer.snap[contractsFileOf(entry.file)]);
  await drop(outer, entry.file);
  await drop(outer, contractsFileOf(entry.file));
  await point(outer, entry.id, to);
}

async function exchange(outer: Outer, one: string, two: string): Promise<void> {
  await drop(outer, one);
  await drop(outer, two);
  await put(outer, one, outer.snap[two]);
  await put(outer, two, outer.snap[one]);
}

function swapWhole({ hasKeptContracts }: { hasKeptContracts: boolean }): OuterChange {
  return async (outer) => {
    const { action, snap, entries, listedEntry } = outer;
    const whole = entries.filter((entry) => keysIn(snap[entry.file]).id === entry.id);
    const entry = whole[action.other % Math.max(whole.length, 1)];

    if (listedEntry === undefined || entry === undefined || entry === listedEntry) {
      return false;
    }

    await exchange(outer, listedEntry.file, entry.file);

    if (!hasKeptContracts) {
      await exchange(outer, contractsFileOf(listedEntry.file), contractsFileOf(entry.file));
    }

    await point(outer, listedEntry.id, entry.file);
    await point(outer, entry.id, listedEntry.file);

    return true;
  };
}

function dropEntry({ hasDroppedFiles }: { hasDroppedFiles: boolean }): OuterChange {
  return onEntry(async (outer, listedEntry) => {
    const { run, snap } = outer;
    const files = filesOf(snap, listedEntry);

    run.removed.push({ entry: listedEntry, files });
    await run.world.edit((all) => all.filter((entry) => entry.id !== listedEntry.id));

    if (hasDroppedFiles) {
      for (const key of Object.keys(files)) {
        await drop(outer, key);
      }
    }
  });
}

async function putBack(outer: Outer, files: FileTexts): Promise<void> {
  for (const [key, content] of Object.entries(files)) {
    if (!(key in outer.snap)) {
      await put(outer, key, content);
    }
  }
}

function returnEntry({ hasReturnedFiles }: { hasReturnedFiles: boolean }): OuterChange {
  return async (outer) => {
    const { run, action, snap, entries } = outer;
    const back = run.removed[action.which % Math.max(run.removed.length, 1)];

    if (back === undefined) {
      return false;
    }

    const { entry, files } = back;
    const isHeld = entries.some((listed) => listed.id === entry.id || listed.file === entry.file);
    const inside = snap[entry.file];
    const isForeign = inside !== undefined && keysIn(inside).id !== entry.id;

    if (isHeld || isForeign) {
      return false;
    }

    if (hasReturnedFiles) {
      await putBack(outer, files);
    }

    await run.world.edit((all) => [entry, ...all]);

    return true;
  };
}

async function reorder({ run, action }: Outer): Promise<boolean> {
  await run.world.edit((all) => [
    ...all.slice(action.which % (all.length + 1)),
    ...all.slice(0, action.which % (all.length + 1)),
  ]);

  return true;
}

// Of any two entries, so that a second swap may put the first right
function swapAny({ isOfEntries }: { isOfEntries: boolean }): OuterChange {
  return async (outer) => {
    const { action, entries } = outer;
    const one = entries[action.which % Math.max(entries.length, 1)];
    const two = entries[action.other % Math.max(entries.length, 1)];

    if (one === undefined || two === undefined || one === two) {
      return false;
    }

    if (isOfEntries) {
      await point(outer, one.id, two.file);
      await point(outer, two.id, one.file);

      return true;
    }

    await exchange(outer, one.file, two.file);

    return true;
  };
}

/** The file of the entry is written again with what `patch` makes of it. */
async function rewrite(outer: Outer, entry: RawEntry, patch: object): Promise<void> {
  await put(outer, entry.file, toJsonText({ ...JSON.parse(outer.snap[entry.file]!), ...patch }));
}

async function moveNewer(outer: Outer, entry: RawEntry): Promise<void> {
  const to = `schemas/next${nextNumber(outer)}.json`;

  await put(outer, to, toJsonText({ ...JSON.parse(outer.snap[entry.file]!), formatVersion: 2 }));
  await point(outer, entry.id, to);
}

async function forbidReading({ run }: Outer, entry: RawEntry): Promise<void> {
  for (const one of run.ones) {
    for (const op of ['readBytes', 'readText'] as const) {
      one.storage.break(op, entry.file);
    }
  }
}

// Every entry gets a file that is its own, and every file can be read
async function putRight(outer: Outer): Promise<boolean> {
  const { run, snap, entries } = outer;

  for (const one of run.ones) {
    one.storage.mend();
  }

  for (const entry of entries) {
    const { id, formatVersion } = keysIn(snap[entry.file]);

    if (id !== entry.id || formatVersion === 2) {
      await put(outer, entry.file, toJsonText(schemaOf(entry.id, entry.name)));
      await drop(outer, contractsFileOf(entry.file));
    }
  }

  return entries.length > 0;
}

const CHANGES: Record<Exclude<Kind, WindowKind>, OuterChange> = {
  [ROOT]: changeRoot,
  move: onEntry(move),
  swap: swapWhole({ hasKeptContracts: false }),
  'swap, contracts stay': swapWhole({ hasKeptContracts: true }),
  'drop the entry': dropEntry({ hasDroppedFiles: false }),
  'drop the entry and the files': dropEntry({ hasDroppedFiles: true }),
  'return the entry': returnEntry({ hasReturnedFiles: false }),
  'return the entry and the files': returnEntry({ hasReturnedFiles: true }),
  reorder,
  'drop the file': onEntry((outer, entry) => drop(outer, entry.file)),
  'swap the schema files': swapAny({ isOfEntries: false }),
  'swap the entries': swapAny({ isOfEntries: true }),
  'move, a newer format': onEntry(moveNewer),
  'change the id inside': onEntry((outer, entry) =>
    rewrite(outer, entry, { id: `sch_alien${nextNumber(outer)}` }),
  ),
  'raise the version': onEntry((outer, entry) => rewrite(outer, entry, { formatVersion: 2 })),
  'damage the file': onEntry((outer, entry) => put(outer, entry.file, '<<<<<<< HEAD')),
  'forbid the reading': onEntry(forbidReading),
  'put it right': putRight,
};

/** Another program changes entries and files so that no entry names the file of another schema. True when it did. */
export async function outside(run: Run, action: Action): Promise<boolean> {
  const snap = await run.world.snap();
  const entries = entriesIn(snap);
  const whole = entries.filter((entry) => keysIn(snap[entry.file]).id === entry.id);
  const listedEntry = whole[action.which % Math.max(whole.length, 1)];
  const change = CHANGES[action.kind as Exclude<Kind, WindowKind>];

  return change({ run, action, snap, entries, listedEntry });
}
