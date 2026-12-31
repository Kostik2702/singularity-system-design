// The steps of a random run: the operation of the window and what another program does before and inside it.
import { contractsFileOf } from '@/storage/projects';
import {
  Window,
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  schemaOf,
  toJsonText,
} from '@tests/storage/stale-project/support';
import type { RawEntry, World } from '@tests/storage/stale-project/support';

const KINDS = [
  'contracts',
  'contracts',
  'contracts',
  'start over',
  'save',
  'save Z',
  'rename Z',
  'create',
  'delete D',
] as const;

export type Kind = (typeof KINDS)[number];

/** What another program does to X: `C` is the contracts file under the entry or of the window, `S` the schema file. */
const OUTSIDE = [
  'drop the entry and C',
  'drop the entry and C',
  'drop the entry',
  'return the entry',
  'drop everything of X',
  'erase C',
  'C of Z',
  'drop the entry, C of Z',
  'drop the entry, C of a gone schema',
  'drop the entry, C is junk',
  'C without schemaId',
  'drop the entry, C is newer',
  'C as it was',
  'erase S',
  'S as it was',
  'S of a third schema',
  'S is junk',
  'S is newer',
] as const;

type Outside = (typeof OUTSIDE)[number];

export interface Step {
  kind: Kind;
  /** Between two operations. */
  between?: Outside;
  /** Inside the operation: before which call, what. */
  mid: { callNumber: number; act: Outside }[];
  failures: number[];
}

export function draw(random: () => number): Step {
  const pick = <Item>(all: readonly Item[]): Item => all[Math.floor(random() * all.length)]!;
  const mid: Step['mid'] = [];
  const many = random();

  const countOf = () => {
    if (many < 0.35) {
      return 0;
    }

    if (many < 0.7) {
      return 1;
    }

    return 3;
  };

  const count = countOf();

  for (let i = 0; i < count; i += 1) {
    mid.push({ callNumber: 1 + Math.floor(random() * 11), act: pick(OUTSIDE) });
  }

  return {
    kind: pick(KINDS),
    between: random() < 0.3 ? pick(OUTSIDE) : undefined,
    mid,
    failures: random() < 0.2 ? [1 + Math.floor(random() * 11)] : [],
  };
}

/**
 * The way to a file read under the mark of the own one, too long for chance: a file comes right before the ask for the
 * mark that follows a write; the next write cannot ask, reads it and leaves it; then one more write.
 */
export function drawScene(random: () => number): Step[] {
  const laid = ['C of Z', 'C without schemaId', 'C as it was'] as const;
  const act = laid[Math.floor(random() * laid.length)] ?? 'C as it was';

  return [
    { kind: 'contracts', mid: [{ callNumber: 5, act }], failures: [] },
    // The ask for the mark, then the copy
    { kind: 'contracts', mid: [], failures: [3, 6] },
    { kind: 'contracts', mid: [], failures: [] },
  ];
}

const GONE = toJsonText(contractsOf('sch_gone', '/gone'));
const NEWER = toJsonText({ ...contractsOf('sch_gone'), formatVersion: 99 });

/** Where the schema X lies when the other program comes, and what project.json lists. */
interface Place {
  world: World;
  all: RawEntry[];
  schema: string;
  contracts: string;
}

async function erase({ world }: Place, file: string): Promise<void> {
  const isThere = await world.has(file);

  if (isThere) {
    await world.remove(file);
  }
}

function dropEntry({ world }: Place) {
  return world.edit((list) => list.filter((listedEntry) => listedEntry.id !== SCHEMA_X.id));
}

async function returnEntry({ world, all, schema }: Place): Promise<void> {
  // No entry names the file of another: a second window would not do that either
  if (all.some((listedEntry) => listedEntry.id === SCHEMA_X.id || listedEntry.file === schema)) {
    return;
  }

  await world.edit((list) => [...list, { id: SCHEMA_X.id, file: schema, name: SCHEMA_X.name }]);
}

async function dropEntryAndContracts(place: Place): Promise<void> {
  await dropEntry(place);
  await erase(place, place.contracts);
}

async function dropAll(place: Place): Promise<void> {
  await dropEntry(place);
  await erase(place, place.schema);
  await erase(place, place.contracts);
}

function putContracts({ world, contracts }: Place, content: string) {
  return world.put(contracts, content);
}

/** The entry is dropped and the contracts file gets `content`. */
function dropEntryWith(content: string) {
  return async (place: Place) => {
    await dropEntry(place);
    await putContracts(place, content);
  };
}

function putSchema({ world, schema }: Place, content: string) {
  return world.put(schema, content);
}

const OF_SCHEMA_Z = toJsonText(contractsOf(SCHEMA_Z.id, '/z put there'));

const ACTS: Record<Outside, (place: Place) => Promise<unknown>> = {
  'drop the entry': dropEntry,
  'drop the entry and C': dropEntryAndContracts,
  'return the entry': returnEntry,
  'drop everything of X': dropAll,
  'erase C': (place) => erase(place, place.contracts),
  'C of Z': (place) => putContracts(place, OF_SCHEMA_Z),
  'drop the entry, C of Z': dropEntryWith(OF_SCHEMA_Z),
  'drop the entry, C of a gone schema': dropEntryWith(GONE),
  'drop the entry, C is junk': dropEntryWith('<<<<<<< HEAD'),
  'C without schemaId': (place) => putContracts(place, '{"formatVersion": 1, "edges": {}}'),
  'drop the entry, C is newer': dropEntryWith(NEWER),
  'C as it was': (place) => putContracts(place, toJsonText(contractsOf(SCHEMA_X.id))),
  'erase S': (place) => erase(place, place.schema),
  'S as it was': (place) => putSchema(place, toJsonText(schemaOf(SCHEMA_X.id, SCHEMA_X.name))),
  'S of a third schema': (place) => putSchema(place, toJsonText(schemaOf('sch_third', 'third'))),
  'S is junk': (place) => putSchema(place, '<<<<<<< HEAD'),
  'S is newer': (place) =>
    putSchema(place, toJsonText({ ...schemaOf(SCHEMA_X.id, SCHEMA_X.name), formatVersion: 99 })),
};

export async function outside(world: World, act: Outside, one: Window): Promise<void> {
  const all = await world.entries();
  const schema =
    all.find((listedEntry) => listedEntry.id === SCHEMA_X.id)?.file ?? one.fileOf(SCHEMA_X.id)!;

  await ACTS[act]({ world, all, schema, contracts: contractsFileOf(schema) });
}
