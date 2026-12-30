// SSD-876 (tester), through the session: an edit of the open schema X while Z is being created. S-4…S-8, S-11…S-13
// and S-15 of the ticket.
import { afterEach, describe, expect, it } from 'vitest';
import { SCHEMA_A, contractsOf, toJsonText } from '@tests/storage/stale-project/support';
import { XC, edited } from './stage';
import { docOf, jsonAt, takeOut } from './move';
import {
  MANIFEST,
  NEW,
  P0,
  P1,
  SCHEMA_X,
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

function idle(stage: Stage) {
  return until(() => expect(busy(stage)).toBe(false));
}

describe('S-4 an edit at any moment of the creation leaves X open', () => {
  const titleOf = (stage: Stage) => (docOf(stage)!.edges.e_1![0] as { title?: string }).title;
  const moved = { act: shift, has: place, after: P1 as unknown, before: P0 as unknown };
  const titled = {
    act: (stage: Stage) => stage.retitle('renamed'),
    has: titleOf as (stage: Stage) => unknown,
    after: 'renamed' as unknown,
    before: 'loaded' as unknown,
  };

  it.each([
    ['the file of Z is written', NEW, moved],
    ['project.json is written', MANIFEST, titled],
    ['the contracts of the returned X are written', XC, moved],
  ])('while %s', async (_, file, change) => {
    const stage = await edited();
    const x = stage.open();

    if (file === XC) {
      await takeOut(stage, [XC]);
    }

    const gate = park(stage, file);
    const done = stage.session.create('new');

    await parkedIn(gate, done);
    change.act(stage);
    gate.go();

    expect(await done).toEqual({ ok: true });
    await idle(stage);
    expect(stage.open()).toBe(x);
    expect(await listed(stage)).toContain('new');
    expect(await stage.w.has(NEW)).toBe(true);
    expect(change.has(stage)).toEqual(change.after);
    expect(unsaved(stage)).toBe(true);
    stage.editor().undo();
    expect(change.has(stage)).toEqual(change.before);
  });
});

describe('S-5 the entry of X came back and X was edited', () => {
  it.each(['written', 'refused'])('the contracts of X are %s', async (outcome) => {
    const stage = await edited({ autosave: true });
    const x = stage.open();
    const contracts = docOf(stage);

    await takeOut(stage, [XC]);

    if (outcome === 'refused') {
      stage.st.break('writeText', XC);
    }

    const { done, go } = await creating(stage);

    shift(stage);
    go();
    expect(await done).toEqual({ ok: true });
    await idle(stage);

    expect(stage.open()).toBe(x);
    expect(place(stage)).toEqual(P1);
    expect(await listed(stage)).toContain('new');

    if (outcome === 'refused') {
      await until(() => expect(stage.status()).toBe('error'));
      expect(await stage.w.has(XC)).toBe(false);
      stage.st.mend();
      await stage.save();
    }

    await until(() => expect(stage.status()).toBe('saved'));
    expect(unsaved(stage)).toBe(false);
    expect(await jsonAt(stage, XC)).toEqual(contracts);
    expect((await onDisk(stage)).place).toEqual(P1);
  });
});

it('S-6 the write of X that stayed is refused: the error is of X, not of the creation', async () => {
  const stage = await edited({ autosave: true });
  const x = stage.open();
  const { done, go } = await creating(stage);

  shift(stage);
  stage.st.break('writeText', SCHEMA_X.file);
  go();
  expect(await done).toEqual({ ok: true });
  await idle(stage);

  expect(stage.open()).toBe(x);
  await until(() => expect(stage.status()).toBe('error'));
  expect(stage.error()).toMatchObject({ code: expect.any(String) as string });
  expect(place(stage)).toEqual(P1);
  expect(unsaved(stage)).toBe(true);
  expect(stage.session.getSnapshot().notice).toBeNull();
  expect((await listed(stage)).filter((name) => name === 'new')).toHaveLength(1);

  stage.st.mend();
  await stage.save();
  expect((await onDisk(stage)).place).toEqual(P1);
  expect(unsaved(stage)).toBe(false);
});

describe('S-7 the node is dropped under the open question', () => {
  it.each([
    ['cancel', 'x', { name: 'Of sch_x', place: P0 }, false],
    ['save', 'new', { name: 'Edited', place: P1 }, true],
    ['discard', 'new', { name: 'Of sch_x', place: P0 }, true],
  ] as const)('%s', async (answer, open, file, made) => {
    const stage = await edited();
    const x = stage.open();
    const asked = questions(stage);

    renameNode(stage);
    const done = stage.session.create('new');

    expect(stage.question()).not.toBeNull();
    shift(stage);
    stage.session.answerLeave(answer);
    expect((await done).ok).toBe(made);
    await idle(stage);

    expect(openName(stage)).toBe(open);
    expect(asked()).toBe(1);
    expect(stage.question()).toBeNull();
    expect(await onDisk(stage)).toEqual(file);
    expect((await listed(stage)).filter((name) => name === 'new')).toHaveLength(made ? 1 : 0);

    if (answer === 'cancel') {
      expect(stage.open()).toBe(x);
      expect([nodeName(stage), place(stage), unsaved(stage)]).toEqual(['Edited', P1, true]);
    }
  });
});

it('S-8 an edit after "Don\'t save": X stays with both edits, and the next way out asks of it', async () => {
  const stage = await edited();
  const x = stage.open();
  const asked = questions(stage);

  renameNode(stage);
  const gate = park(stage, NEW);
  const done = stage.session.create('new');

  stage.session.answerLeave('discard');
  await parkedIn(gate, done);
  shift(stage);
  gate.go();
  expect(await done).toEqual({ ok: true });
  await idle(stage);

  expect(stage.open()).toBe(x);
  expect([nodeName(stage), place(stage), unsaved(stage)]).toEqual(['Edited', P1, true]);
  expect(await onDisk(stage)).toEqual({ name: 'Of sch_x', place: P0 });
  expect(asked()).toBe(1);

  expect((await stage.leave()).name).toBe('x');
  stage.session.answerLeave('save');
  await until(() => expect(stage.onLeave).toHaveBeenCalledTimes(1));
  expect(await onDisk(stage)).toEqual({ name: 'Edited', place: P1 });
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
      const stage = await edited({ autosave: true });

      shift(stage);
      expect(await stage.session.create('new')).toEqual({ ok: true });
      expect((await onDisk(stage)).place).toEqual(P1);

      return stage;
    },
    'the contracts of X are read meanwhile, the count of the edge is set by them': async () => {
      const { createStage } = await import('./stage');
      const stage = await createStage();
      const doc = contractsOf(SCHEMA_X.id) as unknown as { edges: { e_1: object[] } };

      doc.edges.e_1.push({ id: 'c_2', form: 'http', method: 'GET', path: '/two' });
      await stage.w.put(XC, toJsonText(doc));
      stage.st.log = [];
      const x = stage.open();
      const count = () => x.store.getState().schema.edges[0]!.contractCount;

      expect(count()).toBe(1);
      const read = park(stage, XC, 1, 'readText');
      const entering = x.contracts.enter();

      await read.reached;
      const { done, go } = await creating(stage);

      expect(count()).toBe(1);
      read.go();
      await entering;
      expect(count()).toBe(2);
      expect(x.persistence.hasUnsavedChanges()).toBe(false);
      go();
      expect(await done).toEqual({ ok: true });

      return stage;
    },
    'the entry of X came back, its contracts are written beside it': async () => {
      const stage = await edited();
      const contracts = docOf(stage);

      await takeOut(stage, [XC]);
      expect(await stage.session.create('new')).toEqual({ ok: true });
      expect(await jsonAt(stage, XC)).toEqual(contracts);

      return stage;
    },
    'no autosave, X is written': async () => {
      const stage = await edited();
      const before = await stage.w.get(SCHEMA_X.file);

      expect(await stage.session.create('new')).toEqual({ ok: true });
      expect(await stage.w.get(SCHEMA_X.file)).toBe(before);

      return stage;
    },
  };

  it.each(Object.keys(CASES))('%s', async (name) => {
    const stage = await CASES[name]!();

    await idle(stage);
    expect(openName(stage)).toBe('new');
    expect(stage.calls()).toEqual(REFERENCE[name]);
  });
});

describe('S-12 a click made during the creation runs after it when X stayed', () => {
  const during = async (autosave: boolean, click: (stage: Stage) => void) => {
    const stage = await edited({ autosave, seeds: [SCHEMA_X, SCHEMA_A] });
    const x = stage.open();
    const { done, go } = await creating(stage);

    shift(stage);
    click(stage);
    click(stage);
    expect(stage.onLeave).not.toHaveBeenCalled();
    expect(stage.open()).toBe(x);
    go();
    expect(await done).toEqual({ ok: true });

    return { s: stage, x };
  };

  const once = async (stage: Stage) =>
    expect((await listed(stage)).filter((name) => name === 'new')).toHaveLength(1);
  const toProjects = (stage: Stage) => stage.session.leave();
  const toY = (stage: Stage) => stage.session.select(SCHEMA_A.id);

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

    await until(() => expect(s.open().schemaId).toBe(SCHEMA_A.id));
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
    const { s, x } = await during(false, (stage) => stage.session.select(SCHEMA_X.id));

    await idle(s);
    expect(s.open()).toBe(x);
    expect(place(s)).toEqual(P1);
    expect(s.question()).toBeNull();
    expect(s.calls().filter((call) => call === `readText ${SCHEMA_X.file}`)).toEqual([]);
    await once(s);
  });
});

describe('S-13 Z is not created after the shift', () => {
  it.each([true, false])('autosave %s', async (autosave) => {
    const stage = await edited({ autosave });
    const x = stage.open();

    stage.st.break('writeText', NEW);
    mouse.press();
    const { done, go } = await creating(stage);

    mouse.move();
    shift(stage);
    mouse.release();
    go();
    const result = await done;

    await idle(stage);

    expect(result).toMatchObject({ ok: false, error: { code: expect.any(String) as string } });
    expect(stage.session.getSnapshot().notice).toMatchObject({ kind: 'create' });
    expect(stage.open()).toBe(x);
    expect(place(stage)).toEqual(P1);
    expect(await listed(stage)).not.toContain('new');

    if (autosave) {
      await until(async () => expect((await onDisk(stage)).place).toEqual(P1));
    } else {
      expect(unsaved(stage)).toBe(true);
      expect((await onDisk(stage)).place).toEqual(P0);
    }
  });
});

it('S-15 the shift comes while X is written before the creation: X stays', async () => {
  const stage = await edited({ autosave: true });
  const x = stage.open();

  renameNode(stage);
  const gate = park(stage, SCHEMA_X.file);

  mouse.press();
  const done = stage.session.create('new');

  mouse.move();
  await parkedIn(gate, done);
  shift(stage);
  mouse.release();
  gate.go();
  expect(await done).toEqual({ ok: true });
  await idle(stage);

  expect(stage.open()).toBe(x);
  expect(await listed(stage)).toContain('new');
  await until(async () => expect(await onDisk(stage)).toEqual({ name: 'Edited', place: P1 }));
});
