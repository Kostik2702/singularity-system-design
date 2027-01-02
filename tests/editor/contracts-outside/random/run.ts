// One random run: a window over a folder in memory, another program and a storage that refuses.
import { SCHEMA_X, SCHEMA_Z, memoryWorld } from '@tests/storage/stale-project/support';
import { CONTRACTS_PATH_X, createCall, sheetOf } from '@tests/editor/stale-project/orphan/room';
import { OtherProgram } from './changes';
import { Dice } from './dice';
import { Journal } from './journal';
import { meaningOf } from './meaning';
import { nothingMet } from './met';
import { Person, openWindow } from './person';
import { watchStorage } from './storage';
import type { Meddle } from './storage';

const EDGES = ['e1', 'e3'];

type Step = [string, () => Promise<void> | void];

function stepsOf(person: Person, other: OtherProgram): Step[] {
  const editAndSave: Step = ['edit and save', () => person.editAndSave()];
  const enter: Step = ['enter', () => person.enter()];

  return [
    editAndSave,
    editAndSave,
    editAndSave,
    ['save', () => person.save()],
    ['edit', () => person.edit()],
    ['change', () => other.change()],
    ['change', () => other.change('of this diagram')],
    enter,
    enter,
    ['leave', () => person.leave()],
    ['export', () => person.readForExport()],
    ['the entry over a damaged file', () => person.enterDamaged()],
    ['start over', () => person.startOver()],
    ['reverse and save', () => person.reverseAndSave()],
  ];
}

/** The disk is well again: the edits of the window land, with nothing written over in silence. */
async function finish(person: Person, other: OtherProgram, journal: Journal): Promise<void> {
  const text = await other.lies();

  if (text !== null && meaningOf(text, journal.file).startsWith('other')) {
    await other.put(null);
  }

  if (person.phase !== 'ready') {
    return;
  }

  person.edit();
  const { document } = person;

  await person.save();
  const landed = (await other.lies()) ?? '';

  if (meaningOf(landed, journal.file) !== meaningOf(document, journal.file)) {
    journal.faults.push(`the edit is not on the disk: ${landed} instead of ${document}`);
  }
}

export async function createRun(seed: number) {
  const dice = new Dice(seed);
  const world = await memoryWorld([SCHEMA_X, SCHEMA_Z]);
  const path = world.path(CONTRACTS_PATH_X);
  const file = { path, schemaId: SCHEMA_X.id, edges: new Set(EDGES) };
  const journal = new Journal(file, nothingMet());
  const other = new OtherProgram(world, journal, dice);
  const { story } = journal;
  let isMeddling = false;

  const meddle: Meddle = async (call) => {
    if (!isMeddling) {
      return null;
    }

    const chance = dice.roll();
    const name = call.replace(world.dir, '');

    if (chance < 0.06) {
      journal.met.changedInSave += 1;
      story.push(`  before ${name}`);
      await other.change();
    }

    if (chance <= 0.93) {
      return null;
    }

    const refusal = dice.pick(['before', 'after'] as const);

    journal.met.refusedByStorage += 1;
    story.push(`  refused ${refusal} ${name}`);

    return refusal;
  };

  const first = other.version(dice.roll() < 0.3 ? { e_lost: [createCall('c2')] } : {});
  const start = dice.roll() < 0.3 ? await other.twice(first) : first;

  other.earlier.push(start);
  await world.put(SCHEMA_X.file, sheetOf(EDGES));
  await world.put(CONTRACTS_PATH_X, start);
  const session = await openWindow(world, watchStorage({ inner: world.inner, journal }, meddle));
  const person = new Person(session, other, journal);
  const steps = stepsOf(person, other);

  await person.enter();

  return {
    story,
    met: journal.met,
    faults: journal.faults,
    async step() {
      const [name, act] = dice.pick(steps);

      isMeddling = true;
      story.push(`${name} (${person.phase})`);
      await act();
      isMeddling = false;
      await person.judgeBars();
    },
    async finish() {
      story.push('finish');
      await finish(person, other, journal);
      await person.judgeBars();
      session.dispose();
    },
  };
}
