// What is checked on the disk and on the screen when a run is at rest.
import { expect } from 'vitest';
import { contractsFileOf } from '@/storage/projects';
import { calm } from '@tests/editor/turn/support';
import { signRule } from './notices';
import { type Owed, type Sim, say, nameOf } from './sim';

async function expectFilesListed(sim: Sim, when: string) {
  const { schemas } = await sim.world.files.manifest();

  for (const { id, file } of schemas) {
    sim.fileOf.set(id, file);
    const text = JSON.parse(await sim.world.disk.inner.readText(`/projects/p/${file}`)) as {
      id: string;
    };

    expect(text.id, say(sim, `${when}: the file of ${nameOf(sim, id)}`)).toBe(id);
  }
}

async function expectChangeKept(sim: Sim, when: string, { of, name: what, hasContract }: Owed) {
  const open = sim.hasLeft ? null : sim.world.now().session;
  const file = sim.fileOf.get(of)!;
  const text = await sim.world.disk.inner
    .readText(`/projects/p/${hasContract ? contractsFileOf(file) : file}`)
    .catch(() => '');
  const state = open?.schemaId === of ? open.store.getState() : null;
  const shown = JSON.stringify(hasContract ? state?.contracts : state?.schema) ?? '';

  expect(
    text.includes(`"${what}"`) || shown.includes(`"${what}"`),
    say(sim, `${when}: ${what} of ${nameOf(sim, of)} is gone without a word`),
  ).toBe(true);
}

/** The list, the files and what the user has done are one thing. */
export async function onDisk(sim: Sim, when: string) {
  await expectFilesListed(sim, when);

  for (const owed of sim.owed) {
    await expectChangeKept(sim, when, owed);
  }
}

export function isFree(sim: Sim) {
  return (
    !sim.world.now().isBusy && sim.waiting.length === 0 && sim.world.now().leaveQuestion === null
  );
}

async function rest(sim: Sim) {
  sim.running = null;
  sim.startedTo = null;
  await calm(8);

  if (isFree(sim) && sim.parked.length === 0) {
    await onDisk(sim, 'at rest');
  }
}

/** At rest the disk is read; in every other run the sign is looked at too. */
export async function lookAround(sim: Sim) {
  if (isFree(sim)) {
    await rest(sim);
  }

  // Not at every step: the wait lets the steps under way go on to their next call
  if (!sim.hasLeft && sim.seed % 2 === 0) {
    await calm(30);
    signRule(sim);
  }
}
