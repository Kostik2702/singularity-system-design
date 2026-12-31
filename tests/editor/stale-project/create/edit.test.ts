// An edit of the open schema X while Z is being created.
import { afterEach, describe, expect, it } from 'vitest';
import { SCHEMA_A, contractsOf, toJsonText } from '@tests/storage/stale-project/support';
import { CONTRACTS_PATH_X, edited } from '@tests/editor/stale-project/stage';
import { docOf, jsonAt, takeOut } from '@tests/editor/stale-project/move';
import {
  MANIFEST,
  NEW,
  START_PLACE,
  MOVED_PLACE,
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
} from './edit';
import type { Stage } from './edit';

afterEach(() => mouse.cancel());

function idle(stage: Stage) {
  return until(() => expect(busy(stage)).toBe(false));
}

interface Creation {
  autosave: boolean;
  click: (stage: Stage) => void;
}

describe('an edit at any moment of the creation leaves X open', () => {
  const titleOf = (stage: Stage) => (docOf(stage)!.edges.e_1![0] as { title?: string }).title;
  const moved = {
    act: shift,
    has: place,
    after: MOVED_PLACE as unknown,
    before: START_PLACE as unknown,
  };
  const titled = {
    act: (stage: Stage) => stage.retitle('renamed'),
    has: titleOf as (stage: Stage) => unknown,
    after: 'renamed' as unknown,
    before: 'loaded' as unknown,
  };

  it.each([
    ['the file of Z is written', NEW, moved],
    ['project.json is written', MANIFEST, titled],
    ['the contracts of the returned X are written', CONTRACTS_PATH_X, moved],
  ])('while %s', async (_, file, change) => {
    const stage = await edited();
    const opened = stage.open();

    if (file === CONTRACTS_PATH_X) {
      await takeOut(stage, [CONTRACTS_PATH_X]);
    }

    const gate = park(stage, file);
    const done = stage.session.create('new');

    await parkedIn(gate, done);
    change.act(stage);
    gate.go();

    expect(await done).toEqual({ ok: true });
    await idle(stage);
    expect(stage.open()).toBe(opened);
    expect(await listed(stage)).toContain('new');
    expect(await stage.world.has(NEW)).toBe(true);
    expect(change.has(stage)).toEqual(change.after);
    expect(unsaved(stage)).toBe(true);
    stage.editor().undo();
    expect(change.has(stage)).toEqual(change.before);
  });
});

describe('the entry of X came back and X was edited', () => {
  it.each(['written', 'refused'])('the contracts of X are %s', async (outcome) => {
    const stage = await edited({ autosave: true });
    const opened = stage.open();
    const contracts = docOf(stage);

    await takeOut(stage, [CONTRACTS_PATH_X]);

    if (outcome === 'refused') {
      stage.storage.break('writeText', CONTRACTS_PATH_X);
    }

    const { done, go } = await creating(stage);

    shift(stage);
    go();
    expect(await done).toEqual({ ok: true });
    await idle(stage);

    expect(stage.open()).toBe(opened);
    expect(place(stage)).toEqual(MOVED_PLACE);
    expect(await listed(stage)).toContain('new');

    if (outcome === 'refused') {
      await until(() => expect(stage.status()).toBe('error'));
      expect(await stage.world.has(CONTRACTS_PATH_X)).toBe(false);
      stage.storage.mend();
      await stage.save();
    }

    await until(() => expect(stage.status()).toBe('saved'));
    expect(unsaved(stage)).toBe(false);
    expect(await jsonAt(stage, CONTRACTS_PATH_X)).toEqual(contracts);
    expect((await onDisk(stage)).place).toEqual(MOVED_PLACE);
  });
});

it('the write of X that stayed is refused: the error is of X, not of the creation', async () => {
  const stage = await edited({ autosave: true });
  const opened = stage.open();
  const { done, go } = await creating(stage);

  shift(stage);
  stage.storage.break('writeText', SCHEMA_X.file);
  go();
  expect(await done).toEqual({ ok: true });
  await idle(stage);

  expect(stage.open()).toBe(opened);
  await until(() => expect(stage.status()).toBe('error'));
  expect(stage.error()).toMatchObject({ code: expect.any(String) as string });
  expect(place(stage)).toEqual(MOVED_PLACE);
  expect(unsaved(stage)).toBe(true);
  expect(stage.session.getSnapshot().notice).toBeNull();
  expect((await listed(stage)).filter((name) => name === 'new')).toHaveLength(1);

  stage.storage.mend();
  await stage.save();
  expect((await onDisk(stage)).place).toEqual(MOVED_PLACE);
  expect(unsaved(stage)).toBe(false);
});

describe('the node is dropped under the open question', () => {
  const ANSWERS = [
    ['cancel', 'x', { name: 'Of sch_x', place: START_PLACE }, false],
    ['save', 'new', { name: 'Edited', place: MOVED_PLACE }, true],
    ['discard', 'new', { name: 'Of sch_x', place: START_PLACE }, true],
  ] as const;

  it.each(ANSWERS.map(([answer, open, file, isMade]) => [answer, { open, file, isMade }] as const))(
    '%s',
    async (answer, { open, file, isMade }) => {
      const stage = await edited();
      const opened = stage.open();
      const asked = questions(stage);

      renameNode(stage);
      const done = stage.session.create('new');

      expect(stage.question()).not.toBeNull();
      shift(stage);
      stage.session.answerLeave(answer);
      expect((await done).ok).toBe(isMade);
      await idle(stage);

      expect(openName(stage)).toBe(open);
      expect(asked()).toBe(1);
      expect(stage.question()).toBeNull();
      expect(await onDisk(stage)).toEqual(file);
      expect((await listed(stage)).filter((name) => name === 'new')).toHaveLength(isMade ? 1 : 0);

      if (answer === 'cancel') {
        expect(stage.open()).toBe(opened);
        expect([nodeName(stage), place(stage), unsaved(stage)]).toEqual([
          'Edited',
          MOVED_PLACE,
          true,
        ]);
      }
    },
  );
});

it('an edit after "Don\'t save": X stays with both edits, and the next way out asks of it', async () => {
  const stage = await edited();
  const opened = stage.open();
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

  expect(stage.open()).toBe(opened);
  expect([nodeName(stage), place(stage), unsaved(stage)]).toEqual(['Edited', MOVED_PLACE, true]);
  expect(await onDisk(stage)).toEqual({ name: 'Of sch_x', place: START_PLACE });
  expect(asked()).toBe(1);

  expect((await stage.leave()).name).toBe('x');
  stage.session.answerLeave('save');
  await until(() => expect(stage.onLeave).toHaveBeenCalledTimes(1));
  expect(await onDisk(stage)).toEqual({ name: 'Edited', place: MOVED_PLACE });
});

describe('what the person did not change does not keep X, and the calls are what they were', () => {
  const CREATE = [
    'exists project.json',
    'readText project.json',
    'mkdir schemas',
    'list schemas',
    'writeText schemas/new.json',
  ];
  const LISTED = ['readText project.json', 'writeText project.json'];
  // Recorded by this very file before the creation was changed, so it shows the calls of the old behaviour.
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
      'fileMark schemas/x.contracts.json',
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
      'fileMark schemas/x.contracts.json',
      'readBytes schemas/x.contracts.json',
      'writeText schemas/x.contracts.json',
      'fileMark schemas/x.contracts.json',
      ...LISTED,
    ],
    'no autosave, X is written': [...CREATE, ...LISTED],
  };
  const CASES: Record<string, () => Promise<Stage>> = {
    'autosave, an edit before the creation is not written yet': async () => {
      const stage = await edited({ autosave: true });

      shift(stage);
      expect(await stage.session.create('new')).toEqual({ ok: true });
      expect((await onDisk(stage)).place).toEqual(MOVED_PLACE);

      return stage;
    },
    'the contracts of X are read meanwhile, the count of the edge is set by them': async () => {
      const { createStage } = await import('@tests/editor/stale-project/stage');
      const stage = await createStage();
      const doc = contractsOf(SCHEMA_X.id) as unknown as { edges: { e_1: object[] } };

      doc.edges.e_1.push({ id: 'c_2', form: 'http', method: 'GET', path: '/two' });
      await stage.world.put(CONTRACTS_PATH_X, toJsonText(doc));
      stage.storage.log = [];
      const opened = stage.open();
      const count = () => opened.store.getState().schema.edges[0]!.contractCount;

      expect(count()).toBe(1);
      const read = park(stage, CONTRACTS_PATH_X, { nth: 1, op: 'readText' });
      const entering = opened.contracts.enter();

      await read.reached;
      const { done, go } = await creating(stage);

      expect(count()).toBe(1);
      read.go();
      await entering;
      expect(count()).toBe(2);
      expect(opened.persistence.hasUnsavedChanges()).toBe(false);
      go();
      expect(await done).toEqual({ ok: true });

      return stage;
    },
    'the entry of X came back, its contracts are written beside it': async () => {
      const stage = await edited();
      const contracts = docOf(stage);

      await takeOut(stage, [CONTRACTS_PATH_X]);
      expect(await stage.session.create('new')).toEqual({ ok: true });
      expect(await jsonAt(stage, CONTRACTS_PATH_X)).toEqual(contracts);

      return stage;
    },
    'no autosave, X is written': async () => {
      const stage = await edited();
      const before = await stage.world.get(SCHEMA_X.file);

      expect(await stage.session.create('new')).toEqual({ ok: true });
      expect(await stage.world.get(SCHEMA_X.file)).toBe(before);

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

describe('a click made during the creation runs after it when X stayed', () => {
  const during = async ({ autosave, click }: Creation) => {
    const stage = await edited({ autosave, seeds: [SCHEMA_X, SCHEMA_A] });
    const opened = stage.open();
    const { done, go } = await creating(stage);

    shift(stage);
    click(stage);
    click(stage);
    expect(stage.onLeave).not.toHaveBeenCalled();
    expect(stage.open()).toBe(opened);
    go();
    expect(await done).toEqual({ ok: true });

    return { stage, opened };
  };

  const once = async (stage: Stage) =>
    expect((await listed(stage)).filter((name) => name === 'new')).toHaveLength(1);
  const toProjects = (stage: Stage) => stage.session.leave();
  const toY = (stage: Stage) => stage.session.select(SCHEMA_A.id);

  it('"Back to projects", autosave: one leave, the shift is in the file', async () => {
    const { stage } = await during({ autosave: true, click: toProjects });

    await until(() => expect(stage.onLeave).toHaveBeenCalledTimes(1));
    await idle(stage);
    expect(stage.onLeave).toHaveBeenCalledTimes(1);
    expect((await onDisk(stage)).place).toEqual(MOVED_PLACE);
    await once(stage);
  });

  it('"Back to projects", no autosave: the question about X, "Don\'t save" leaves once', async () => {
    const { stage, opened } = await during({ autosave: false, click: toProjects });

    await until(() => expect(stage.question()).not.toBeNull());
    expect(stage.question()!.name).toBe('x');
    expect(stage.open()).toBe(opened);
    expect(stage.onLeave).not.toHaveBeenCalled();
    stage.session.answerLeave('discard');
    await until(() => expect(stage.onLeave).toHaveBeenCalledTimes(1));
    expect((await onDisk(stage)).place).toEqual(START_PLACE);
    await once(stage);
  });

  it('the schema Y, autosave: Y is open, the shift is in the file', async () => {
    const { stage } = await during({ autosave: true, click: toY });

    await until(() => expect(stage.open().schemaId).toBe(SCHEMA_A.id));
    expect((await onDisk(stage)).place).toEqual(MOVED_PLACE);
    await once(stage);
  });

  it('the schema Y, no autosave: the question about X, "Cancel" keeps the shift', async () => {
    const { stage, opened } = await during({ autosave: false, click: toY });

    await until(() => expect(stage.question()).not.toBeNull());
    expect(stage.question()!.name).toBe('x');
    stage.session.answerLeave('cancel');
    await idle(stage);
    expect(stage.open()).toBe(opened);
    expect(place(stage)).toEqual(MOVED_PLACE);
    await once(stage);
  });

  it('the schema X itself, no autosave: X as it is, no question, its file is not read', async () => {
    const { stage: scene, opened } = await during({
      autosave: false,
      click: (stage) => stage.session.select(SCHEMA_X.id),
    });

    await idle(scene);
    expect(scene.open()).toBe(opened);
    expect(place(scene)).toEqual(MOVED_PLACE);
    expect(scene.question()).toBeNull();
    expect(scene.calls().filter((call) => call === `readText ${SCHEMA_X.file}`)).toEqual([]);
    await once(scene);
  });
});

describe('Z is not created after the shift', () => {
  it.each([true, false])('autosave %s', async (autosave) => {
    const stage = await edited({ autosave });
    const opened = stage.open();

    stage.storage.break('writeText', NEW);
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
    expect(stage.open()).toBe(opened);
    expect(place(stage)).toEqual(MOVED_PLACE);
    expect(await listed(stage)).not.toContain('new');

    if (autosave) {
      await until(async () => expect((await onDisk(stage)).place).toEqual(MOVED_PLACE));
    } else {
      expect(unsaved(stage)).toBe(true);
      expect((await onDisk(stage)).place).toEqual(START_PLACE);
    }
  });
});

it('the shift comes while X is written before the creation: X stays', async () => {
  const stage = await edited({ autosave: true });
  const opened = stage.open();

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

  expect(stage.open()).toBe(opened);
  expect(await listed(stage)).toContain('new');
  await until(async () =>
    expect(await onDisk(stage)).toEqual({ name: 'Edited', place: MOVED_PLACE }),
  );
});
