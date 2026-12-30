// @vitest-environment node
// SSD-798, S-22 and NFR-1 (tester): nothing is changed from outside, and every action of the screen makes the calls it
// made before the ticket. The lists were taken by this very file on 4abd8e7, before the first edit of the ticket.
import { describe, expect, it } from 'vitest';
import { X, Z } from '@tests/storage/stale-project/support';
import { edited, until } from './stage';
import type { Stage } from './stage';

const pressed = async (s: Stage, act: () => unknown) => {
  await act();
  await s.save();
  expect(s.status()).toBe('saved');
};

const ACTIONS: Record<string, (s: Stage) => Promise<unknown>> = {
  'edits the sheet of X': (s) => pressed(s, () => s.move(40)),
  'edits a field of a contract': (s) => pressed(s, () => s.retitle('next')),
  'adds a contract': (s) =>
    pressed(s, () =>
      s.dispatch({
        type: 'addContract',
        edgeId: 'e_1',
        contract: { id: 'c_2', form: 'http', method: 'GET', path: '/n' },
      }),
    ),
  'reverses the edge': (s) => pressed(s, () => s.reverse()),
  'undoes a saved reversal': async (s) => {
    await pressed(s, () => s.reverse());
    s.st.log = [];
    await pressed(s, () => s.editor().undo());
  },
  'creates a schema': async (s) => expect(await s.session.create('new')).toEqual({ ok: true }),
  'renames Z': async (s) => expect(await s.session.rename(Z.id, 'New')).toEqual({ ok: true }),
  'deletes Z': async (s) => expect(await s.session.remove(Z.id)).toEqual({ ok: true }),
  'opens Z and its contracts': async (s) => {
    s.session.select(Z.id);
    await until(() => expect(s.open().schemaId).toBe(Z.id));
    await s.open().contracts.enter();
    expect(s.editor().contracts.kind).toBe('ready');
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
    'writeText schemas/x.contracts.json',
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
    'writeText schemas/x.contracts.json',
    'readText project.json',
    'writeText project.json',
  ],
  'reverses the edge': [
    'readText project.json',
    'readBytes schemas/x.json',
    'writeText schemas/x.contracts.json',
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
    'writeText schemas/x.contracts.json',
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
  'opens Z and its contracts': ['readText schemas/z.json', 'readText schemas/z.contracts.json'],
};

const run = async (name: string): Promise<string[]> => {
  const s = await edited();

  await ACTIONS[name]!(s);
  await until(() => expect(s.session.getSnapshot().isBusy).toBe(false));
  expect((await s.w.places()).map(([id]) => id)).toContain(X.id);

  return s.calls();
};

describe('S-22 nothing is gone: the journal of the storage is what it was', () => {
  it('has a list for every action', () => {
    expect(Object.keys(REFERENCE)).toEqual(Object.keys(ACTIONS));
  });
  it.each(Object.keys(ACTIONS))('%s', async (name) => {
    expect(await run(name)).toEqual(REFERENCE[name]);
  });
});
