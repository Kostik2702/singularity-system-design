// SSD-876 (tester), through the session: an edit of the open schema X while Z is being created. S-4…S-8, S-11…S-13
// and S-15 of the ticket.
import { afterEach, describe, expect, it } from 'vitest';
import { A, contractsOf, text } from '@tests/storage/stale-project/support';
import { XC, edited } from './stage';
import { docOf, jsonAt, takeOut } from './move';
import {
  MANIFEST,
  NEW,
  P0,
  P1,
  X,
  busy,
  creating,
  listed,
  mouse,
  nodeName,
  onDisk,
  openName,
  park,
  parkedIn,
  place,
  questions,
  renameNode,
  shift,
  unsaved,
  until,
} from './create-edit';
import type { Stage } from './create-edit';

afterEach(() => mouse.cancel());

const idle = (s: Stage) => until(() => expect(busy(s)).toBe(false));

describe('S-4 an edit at any moment of the creation leaves X open', () => {
  const titleOf = (s: Stage) => (docOf(s)!.edges.e_1![0] as { title?: string }).title;
  const moved = { act: shift, has: place, after: P1 as unknown, before: P0 as unknown };
  const titled = {
    act: (s: Stage) => s.retitle('renamed'),
    has: titleOf as (s: Stage) => unknown,
    after: 'renamed' as unknown,
    before: 'loaded' as unknown,
  };

  it.each([
    ['the file of Z is written', NEW, moved],
    ['project.json is written', MANIFEST, titled],
    ['the contracts of the returned X are written', XC, moved],
  ])('while %s', async (_, file, change) => {
    const s = await edited();
    const x = s.open();

    if (file === XC) {
      await takeOut(s, [XC]);
    }

    const gate = park(s, file);
    const done = s.session.create('new');

    await parkedIn(gate, done);
    change.act(s);
    gate.go();

    expect(await done).toEqual({ ok: true });
    await idle(s);
    expect(s.open()).toBe(x);
    expect(await listed(s)).toContain('new');
    expect(await s.w.has(NEW)).toBe(true);
    expect(change.has(s)).toEqual(change.after);
    expect(unsaved(s)).toBe(true);
    s.editor().undo();
    expect(change.has(s)).toEqual(change.before);
  });
});

describe('S-5 the entry of X came back and X was edited', () => {
  it.each(['written', 'refused'])('the contracts of X are %s', async (outcome) => {
    const s = await edited({ autosave: true });
    const x = s.open();
    const contracts = docOf(s);

    await takeOut(s, [XC]);

    if (outcome === 'refused') {
      s.st.break('writeText', XC);
    }

    const { done, go } = await creating(s);

    shift(s);
    go();
    expect(await done).toEqual({ ok: true });
    await idle(s);

    expect(s.open()).toBe(x);
    expect(place(s)).toEqual(P1);
    expect(await listed(s)).toContain('new');

    if (outcome === 'refused') {
      await until(() => expect(s.status()).toBe('error'));
      expect(await s.w.has(XC)).toBe(false);
      s.st.mend();
      await s.save();
    }

    await until(() => expect(s.status()).toBe('saved'));
    expect(unsaved(s)).toBe(false);
    expect(await jsonAt(s, XC)).toEqual(contracts);
    expect((await onDisk(s)).place).toEqual(P1);
  });
});

it('S-6 the write of X that stayed is refused: the error is of X, not of the creation', async () => {
  const s = await edited({ autosave: true });
  const x = s.open();
  const { done, go } = await creating(s);

  shift(s);
  s.st.break('writeText', X.file);
  go();
  expect(await done).toEqual({ ok: true });
  await idle(s);

  expect(s.open()).toBe(x);
  await until(() => expect(s.status()).toBe('error'));
  expect(s.error()).toMatchObject({ code: expect.any(String) as string });
  expect(place(s)).toEqual(P1);
  expect(unsaved(s)).toBe(true);
  expect(s.session.getSnapshot().notice).toBeNull();
  expect((await listed(s)).filter((n) => n === 'new')).toHaveLength(1);

  s.st.mend();
  await s.save();
  expect((await onDisk(s)).place).toEqual(P1);
  expect(unsaved(s)).toBe(false);
});

describe('S-7 the node is dropped under the open question', () => {
  it.each([
    ['cancel', 'x', { name: 'Of sch_x', place: P0 }, false],
    ['save', 'new', { name: 'Edited', place: P1 }, true],
    ['discard', 'new', { name: 'Of sch_x', place: P0 }, true],
  ] as const)('%s', async (answer, open, file, made) => {
    const s = await edited();
    const x = s.open();
    const asked = questions(s);

    renameNode(s);
    const done = s.session.create('new');

    expect(s.question()).not.toBeNull();
    shift(s);
    s.session.answerLeave(answer);
    expect((await done).ok).toBe(made);
    await idle(s);

    expect(openName(s)).toBe(open);
    expect(asked()).toBe(1);
    expect(s.question()).toBeNull();
    expect(await onDisk(s)).toEqual(file);
    expect((await listed(s)).filter((n) => n === 'new')).toHaveLength(made ? 1 : 0);

    if (answer === 'cancel') {
      expect(s.open()).toBe(x);
      expect([nodeName(s), place(s), unsaved(s)]).toEqual(['Edited', P1, true]);
    }
  });
});

it('S-8 an edit after "Don\'t save": X stays with both edits, and the next way out asks of it', async () => {
  const s = await edited();
  const x = s.open();
  const asked = questions(s);

  renameNode(s);
  const gate = park(s, NEW);
  const done = s.session.create('new');

  s.session.answerLeave('discard');
  await parkedIn(gate, done);
  shift(s);
  gate.go();
  expect(await done).toEqual({ ok: true });
  await idle(s);

  expect(s.open()).toBe(x);
  expect([nodeName(s), place(s), unsaved(s)]).toEqual(['Edited', P1, true]);
  expect(await onDisk(s)).toEqual({ name: 'Of sch_x', place: P0 });
  expect(asked()).toBe(1);

  expect((await s.leave()).name).toBe('x');
  s.session.answerLeave('save');
  await until(() => expect(s.onLeave).toHaveBeenCalledTimes(1));
  expect(await onDisk(s)).toEqual({ name: 'Edited', place: P1 });
});

describe('S-11 what the person did not change does not keep X, and the calls are what they were', () => {
  const CREATE = [
    'exists project.json',
    'readText project.json',
    'mkdir schemas',
    'list schemas',
    'writeText schemas/new.json',
  ];
  const LISTED = ['readText project.json', 'writeText project.json'];
  // Taken by this very file on 95f93e5 (SSD-798 is in it), before the change of the ticket.
  const REFERENCE: Record<string, string[]> = {
    'autosave, an edit before the creation is not written yet': [
      'readText project.json',
      'readBytes schemas/x.json',
      'writeText schemas/x.json',
      ...LISTED,
      ...CREATE,
      ...LISTED,
    ],
    'the contracts of X are read meanwhile, the count of the edge is set by them': [
      'readText schemas/x.contracts.json',
      ...CREATE,
      ...LISTED,
    ],
    'the entry of X came back, its contracts are written beside it': [
      ...CREATE,
      'readText project.json',
      'readBytes schemas/x.json',
      'writeText project.json',
      'readText project.json',
      'readBytes schemas/x.json',
      'readBytes schemas/x.contracts.json',
      'writeText schemas/x.contracts.json',
      ...LISTED,
    ],
    'no autosave, X is written': [...CREATE, ...LISTED],
  };
  const CASES: Record<string, () => Promise<Stage>> = {
    'autosave, an edit before the creation is not written yet': async () => {
      const s = await edited({ autosave: true });

      shift(s);
      expect(await s.session.create('new')).toEqual({ ok: true });
      expect((await onDisk(s)).place).toEqual(P1);

      return s;
    },
    'the contracts of X are read meanwhile, the count of the edge is set by them': async () => {
      const { stage } = await import('./stage');
      const s = await stage();
      const doc = contractsOf(X.id) as unknown as { edges: { e_1: object[] } };

      doc.edges.e_1.push({ id: 'c_2', form: 'http', method: 'GET', path: '/two' });
      await s.w.put(XC, text(doc));
      s.st.log = [];
      const x = s.open();
      const count = () => x.store.getState().schema.edges[0]!.contractCount;

      expect(count()).toBe(1);
      const read = park(s, XC, 1, 'readText');
      const entering = x.contracts.enter();

      await read.reached;
      const { done, go } = await creating(s);

      expect(count()).toBe(1);
      read.go();
      await entering;
      expect(count()).toBe(2);
      expect(x.persistence.hasUnsavedChanges()).toBe(false);
      go();
      expect(await done).toEqual({ ok: true });

      return s;
    },
    'the entry of X came back, its contracts are written beside it': async () => {
      const s = await edited();
      const contracts = docOf(s);

      await takeOut(s, [XC]);
      expect(await s.session.create('new')).toEqual({ ok: true });
      expect(await jsonAt(s, XC)).toEqual(contracts);

      return s;
    },
    'no autosave, X is written': async () => {
      const s = await edited();
      const before = await s.w.get(X.file);

      expect(await s.session.create('new')).toEqual({ ok: true });
      expect(await s.w.get(X.file)).toBe(before);

      return s;
    },
  };

  it.each(Object.keys(CASES))('%s', async (name) => {
    const s = await CASES[name]!();

    await idle(s);
    expect(openName(s)).toBe('new');
    expect(s.calls()).toEqual(REFERENCE[name]);
  });
});

describe('S-12 a click made during the creation runs after it when X stayed', () => {
  const during = async (autosave: boolean, click: (s: Stage) => void) => {
    const s = await edited({ autosave, seeds: [X, A] });
    const x = s.open();
    const { done, go } = await creating(s);

    shift(s);
    click(s);
    click(s);
    expect(s.onLeave).not.toHaveBeenCalled();
    expect(s.open()).toBe(x);
    go();
    expect(await done).toEqual({ ok: true });

    return { s, x };
  };

  const once = async (s: Stage) =>
    expect((await listed(s)).filter((n) => n === 'new')).toHaveLength(1);
  const toProjects = (s: Stage) => s.session.leave();
  const toY = (s: Stage) => s.session.select(A.id);

  it('"Back to projects", autosave: one leave, the shift is in the file', async () => {
    const { s } = await during(true, toProjects);

    await until(() => expect(s.onLeave).toHaveBeenCalledTimes(1));
    await idle(s);
    expect(s.onLeave).toHaveBeenCalledTimes(1);
    expect((await onDisk(s)).place).toEqual(P1);
    await once(s);
  });
  it('"Back to projects", no autosave: the question about X, "Don\'t save" leaves once', async () => {
    const { s, x } = await during(false, toProjects);

    await until(() => expect(s.question()).not.toBeNull());
    expect(s.question()!.name).toBe('x');
    expect(s.open()).toBe(x);
    expect(s.onLeave).not.toHaveBeenCalled();
    s.session.answerLeave('discard');
    await until(() => expect(s.onLeave).toHaveBeenCalledTimes(1));
    expect((await onDisk(s)).place).toEqual(P0);
    await once(s);
  });
  it('the schema Y, autosave: Y is open, the shift is in the file', async () => {
    const { s } = await during(true, toY);

    await until(() => expect(s.open().schemaId).toBe(A.id));
    expect((await onDisk(s)).place).toEqual(P1);
    await once(s);
  });
  it('the schema Y, no autosave: the question about X, "Cancel" keeps the shift', async () => {
    const { s, x } = await during(false, toY);

    await until(() => expect(s.question()).not.toBeNull());
    expect(s.question()!.name).toBe('x');
    s.session.answerLeave('cancel');
    await idle(s);
    expect(s.open()).toBe(x);
    expect(place(s)).toEqual(P1);
    await once(s);
  });
  it('the schema X itself, no autosave: X as it is, no question, its file is not read', async () => {
    const { s, x } = await during(false, (stage) => stage.session.select(X.id));

    await idle(s);
    expect(s.open()).toBe(x);
    expect(place(s)).toEqual(P1);
    expect(s.question()).toBeNull();
    expect(s.calls().filter((c) => c === `readText ${X.file}`)).toEqual([]);
    await once(s);
  });
});

describe('S-13 Z is not created after the shift', () => {
  it.each([true, false])('autosave %s', async (autosave) => {
    const s = await edited({ autosave });
    const x = s.open();

    s.st.break('writeText', NEW);
    mouse.press();
    const { done, go } = await creating(s);

    mouse.move();
    shift(s);
    mouse.release();
    go();
    const result = await done;

    await idle(s);

    expect(result).toMatchObject({ ok: false, error: { code: expect.any(String) as string } });
    expect(s.session.getSnapshot().notice).toMatchObject({ kind: 'create' });
    expect(s.open()).toBe(x);
    expect(place(s)).toEqual(P1);
    expect(await listed(s)).not.toContain('new');

    if (autosave) {
      await until(async () => expect((await onDisk(s)).place).toEqual(P1));
    } else {
      expect(unsaved(s)).toBe(true);
      expect((await onDisk(s)).place).toEqual(P0);
    }
  });
});

it('S-15 the shift comes while X is written before the creation: X stays', async () => {
  const s = await edited({ autosave: true });
  const x = s.open();

  renameNode(s);
  const gate = park(s, X.file);

  mouse.press();
  const done = s.session.create('new');

  mouse.move();
  await parkedIn(gate, done);
  shift(s);
  mouse.release();
  gate.go();
  expect(await done).toEqual({ ok: true });
  await idle(s);

  expect(s.open()).toBe(x);
  expect(await listed(s)).toContain('new');
  await until(async () => expect(await onDisk(s)).toEqual({ name: 'Edited', place: P1 }));
});
