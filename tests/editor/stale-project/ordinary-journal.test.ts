// @vitest-environment node
// Nothing is changed from outside: every action makes the calls of the storage it made before saves learned to find a
// moved schema. The lists were recorded by this file then; the asks for the mark of the contracts file came later: one
// before the file is read, one right before it is written and one right after.
import { describe, expect, it } from 'vitest';
import { SCHEMA_X, SCHEMA_Z } from '@tests/storage/stale-project/support';
import { edited, waitUntil } from './stage';
import type { Stage } from './stage';

async function pressed(stage: Stage, act: () => unknown) {
  await act();
  await stage.save();
  expect(stage.status()).toBe('saved');
}

const ACTIONS: Record<string, (stage: Stage) => Promise<unknown>> = {
  'edits the sheet of X': (stage) => pressed(stage, () => stage.move(40)),
  'edits a field of a contract': (stage) => pressed(stage, () => stage.retitle('next')),
  'adds a contract': (stage) =>
    pressed(stage, () =>
      stage.dispatch({
        type: 'addContract',
        edgeId: 'e_1',
        contract: { id: 'c_2', form: 'http', method: 'GET', path: '/n' },
      }),
    ),
  'reverses the edge': (stage) => pressed(stage, () => stage.reverse()),
  'undoes a saved reversal': async (stage) => {
    await pressed(stage, () => stage.reverse());
    stage.storage.log = [];
    await pressed(stage, () => stage.editor().undo());
  },
  'creates a schema': async (stage) =>
    expect(await stage.session.create('new')).toEqual({ ok: true }),
  'renames Z': async (stage) =>
    expect(await stage.session.rename(SCHEMA_Z.id, 'New')).toEqual({ ok: true }),
  'deletes Z': async (stage) =>
    expect(await stage.session.remove(SCHEMA_Z.id)).toEqual({ ok: true }),
  'opens Z and its contracts': async (stage) => {
    stage.session.select(SCHEMA_Z.id);
    await waitUntil(() => expect(stage.open().schemaId).toBe(SCHEMA_Z.id));
    await stage.open().contracts.enter();
    expect(stage.editor().contracts.kind).toBe('ready');
  },
};

const REFERENCE: Record<string, string[]> = {
  'edits the sheet of X': [
    'readText project.json',
    'readBytes schemas/x.json',
    'writeText schemas/x.json',
    'readText project.json',
    'writeText project.json',
  ],
  'edits a field of a contract': [
    'readText project.json',
    'readBytes schemas/x.json',
    'fileMark schemas/x.contracts.json',
    'writeText schemas/x.contracts.json',
    'fileMark schemas/x.contracts.json',
    'readText project.json',
    'writeText project.json',
  ],
  'adds a contract': [
    'readText project.json',
    'readBytes schemas/x.json',
    'writeText schemas/x.json',
    'readText project.json',
    'writeText project.json',
    'readText project.json',
    'readBytes schemas/x.json',
    'fileMark schemas/x.contracts.json',
    'writeText schemas/x.contracts.json',
    'fileMark schemas/x.contracts.json',
    'readText project.json',
    'writeText project.json',
  ],
  'reverses the edge': [
    'readText project.json',
    'readBytes schemas/x.json',
    'fileMark schemas/x.contracts.json',
    'writeText schemas/x.contracts.json',
    'fileMark schemas/x.contracts.json',
    'readText project.json',
    'writeText project.json',
    'readText project.json',
    'readBytes schemas/x.json',
    'writeText schemas/x.json',
    'readText project.json',
    'writeText project.json',
  ],
  'undoes a saved reversal': [
    'readText project.json',
    'readBytes schemas/x.json',
    'fileMark schemas/x.contracts.json',
    'writeText schemas/x.contracts.json',
    'fileMark schemas/x.contracts.json',
    'readText project.json',
    'writeText project.json',
    'readText project.json',
    'readBytes schemas/x.json',
    'writeText schemas/x.json',
    'readText project.json',
    'writeText project.json',
  ],
  'creates a schema': [
    'exists project.json',
    'readText project.json',
    'mkdir schemas',
    'list schemas',
    'writeText schemas/new.json',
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
  'deletes Z': [
    'readText project.json',
    'writeText project.json',
    'readBytes schemas/z.json',
    'readBytes schemas/z.contracts.json',
    'remove schemas/z.json',
    'remove schemas/z.contracts.json',
  ],
  'opens Z and its contracts': [
    'readText schemas/z.json',
    'fileMark schemas/z.contracts.json',
    'readText schemas/z.contracts.json',
  ],
};

async function run(name: string): Promise<string[]> {
  const stage = await edited();

  await ACTIONS[name]!(stage);
  await waitUntil(() => expect(stage.session.getSnapshot().isBusy).toBe(false));
  expect((await stage.world.places()).map(([id]) => id)).toContain(SCHEMA_X.id);

  return stage.calls();
}

describe('nothing is gone: the journal of the storage is what it was', () => {
  it('has a list for every action', () => {
    expect(Object.keys(REFERENCE)).toEqual(Object.keys(ACTIONS));
  });

  it.each(Object.keys(ACTIONS))('%s', async (name) => {
    expect(await run(name)).toEqual(REFERENCE[name]);
  });
});
