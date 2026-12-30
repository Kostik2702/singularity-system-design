// @vitest-environment node
// SSD-798, stage B (tester), through the session: another action brought the entry of the open X back to project.json,
// and its loaded contracts go beside it at once, by a write of their own (FR-25, G-41, K-8, K-9): S-39 of the ticket,
// what happens when that write is refused, and what the writer of the session does meanwhile.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SCHEMA_X, SCHEMA_Z, contractsOf, toJsonText } from '@tests/storage/stale-project/support';
import { XC, edited, createStage, until } from './stage';
import type { Stage } from './stage';
import {
  FORWARD,
  MANIFEST,
  cancelQuestion,
  docOf,
  mine,
  pairAt,
  park,
  takeOut,
  writesOf,
  jsonAt,
  parkedIn,
} from './move';

afterEach(() => vi.useRealTimers());

function saved(stage: Stage) {
  expect(stage.error()).toBeUndefined();
  expect(stage.status()).toBe('saved');
  expect(stage.open().persistence.hasUnsavedChanges()).toBe(false);
}

const ACTS: Record<string, (stage: Stage) => Promise<unknown>> = {
  'renames X': (stage) => stage.session.rename(SCHEMA_X.id, 'New'),
  'renames Z': (stage) => stage.session.rename(SCHEMA_Z.id, 'New'),
  'removes Z': (stage) => stage.session.remove(SCHEMA_Z.id),
  'creates a schema': (stage) => stage.session.create('New'),
};
const names = Object.keys(ACTS);

async function created(stage: Stage) {
  return (await stage.w.entries()).find((entry) => entry.name === 'New')?.id;
}

describe.each([false, true])('S-39 the entry of X is brought back, autosave %s', (autosave) => {
  it.each(names)('the user %s: the contracts of the window lie beside it', async (name) => {
    const stage = await edited({ autosave });
    const doc = docOf(stage);

    await takeOut(stage, [XC]);
    expect(await ACTS[name]!(stage)).toEqual({ ok: true });
    expect(await stage.w.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    expect(await jsonAt(stage, XC)).toEqual(doc);
    saved(stage);
    expect(stage.open().schemaId).toBe(
      name === 'creates a schema' ? await created(stage) : SCHEMA_X.id,
    );
    expect(await stage.copies()).toEqual([]);
    // one write of them, and none of x.json but by its own rename
    expect(writesOf(stage, XC)).toBe(1);
    expect(writesOf(stage, SCHEMA_X.file)).toBe(name === 'renames X' ? 1 : 0);
    const { st, project } = await stage.w.open();
    const { loadContracts } = await import('@/storage/projects');

    expect(await loadContracts({ adapter: st, project }, SCHEMA_X.id)).toMatchObject({
      ok: true,
      value: { doc },
    });
  });
});

describe('the file beside it by the rules of G-28', () => {
  it.each(names)(
    'the user %s: an equal file is not written, a changed one is copied',
    async (name) => {
      for (const changed of [false, true]) {
        const stage = await edited();

        await stage.dropEntry();

        if (changed) {
          await stage.w.put(XC, mine('theirs'));
        }

        const before = await stage.w.get(XC);

        await ACTS[name]!(stage);
        expect(writesOf(stage, XC)).toBe(changed ? 1 : 0);
        const copies = await stage.copies();

        expect(await Promise.all(copies.map((copy) => stage.w.get(`schemas/${copy}`)))).toEqual(
          changed ? [before] : [],
        );
        expect(await stage.titleOnDisk()).toBe('loaded');
      }
    },
  );

  it.each<[string, string, string]>([
    ['the live Z', toJsonText(contractsOf(SCHEMA_Z.id, '/put there')), 'schema_mismatch'],
    ['X of a newer version', mine('later', { formatVersion: 99 }), 'newer_version'],
  ])('the file is of %s: whole, X stays open with the reason', async (_l, there, code) => {
    const stage = await edited();

    await stage.dropEntry();
    await stage.w.put(XC, there);
    expect(await stage.session.create('New')).toEqual({ ok: true });
    expect(await stage.w.get(XC)).toBe(there);
    expect(await stage.copies()).toEqual([]);
    expect(stage.open().schemaId).toBe(SCHEMA_X.id);
    expect(stage.status()).toBe('error');
    expect(stage.error()).toMatchObject({ code });
  });
});

describe('the contracts are refused (K-8)', () => {
  it.each(names)(
    'the user %s: X stays open, unsaved, with the reason, and nothing is a half',
    async (name) => {
      const stage = await edited();
      const session = stage.open();

      await takeOut(stage, [XC]);
      stage.st.break('writeText', XC);
      expect(await ACTS[name]!(stage)).toEqual({ ok: true });
      expect(stage.open()).toBe(session);
      expect(stage.status()).toBe('error');
      expect(stage.error()).toMatchObject({ code: 'io', path: stage.w.path(XC) });
      expect(await stage.w.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);

      if (name === 'creates a schema') {
        const id = await created(stage);

        expect(id).toBeDefined();
        expect(
          stage.session.getSnapshot().project.manifest.schemas.map((entry) => entry.id),
        ).toContain(id);
      }

      expect((await stage.leave()).hasHalfSavedLink ?? false).toBe(false);
      await cancelQuestion(stage);
      stage.st.mend();
      const from = stage.st.log.length;

      await stage.save();
      saved(stage);
      expect(await jsonAt(stage, XC)).toEqual(docOf(stage));
      expect(writesOf(stage, SCHEMA_X.file, from)).toBe(0);
    },
  );

  it('they are written at the second attempt: the new schema opens as usual', async () => {
    const stage = await edited();
    const doc = docOf(stage);

    await takeOut(stage, [XC]);
    stage.st.before('writeText', XC, 1, () => {
      stage.st.break('writeText', XC);
      stage.st.before('readText', MANIFEST, 1, () => stage.st.mend());
    });
    expect(await stage.session.create('New')).toEqual({ ok: true });
    expect(writesOf(stage, XC)).toBe(2);
    expect(await jsonAt(stage, XC)).toEqual(doc);
    expect(stage.open().schemaId).toBe(await created(stage));
    saved(stage);
  });

  it('after "Don’t save" of the sheet: the new schema is made, X stays with both edits unsaved, then is saved', async () => {
    const stage = await edited();
    const sheet = await stage.w.get(SCHEMA_X.file);

    await takeOut(stage, [XC]);
    stage.st.break('writeText', XC);
    stage.move(40);
    const making = stage.session.create('New');

    await until(() => expect(stage.question()).not.toBeNull());
    stage.session.answerLeave('discard');
    expect(await making).toEqual({ ok: true });
    expect(await created(stage)).toBeDefined();
    expect(stage.open().schemaId).toBe(SCHEMA_X.id);
    expect(stage.status()).toBe('error');
    expect(stage.error()).toMatchObject({ code: 'io', path: stage.w.path(XC) });
    expect(stage.open().persistence.hasUnsavedChanges()).toBe(true);
    expect(stage.open().persistence.hasSettledContracts()).toBe(false);
    // the answer holds: the sheet was not written
    expect(await stage.w.get(SCHEMA_X.file)).toBe(sheet);
    // and the hold of the answer is off: the next save writes both
    stage.st.mend();
    await stage.save();
    saved(stage);
    expect((await stage.nodeOnDisk()).x).toBe(40);
    expect(await jsonAt(stage, XC)).toEqual(docOf(stage));
    expect(await stage.session.create('New 2')).toEqual({ ok: true });
    expect(stage.open().schemaId).not.toBe(SCHEMA_X.id);
  });

  it('after "Don’t save" of the sheet, and they are written: the sheet is not, the new schema opens', async () => {
    const stage = await edited();
    const sheet = await stage.w.get(SCHEMA_X.file);
    const doc = docOf(stage);

    await takeOut(stage, [XC]);
    stage.move(40);
    const making = stage.session.create('New');

    await until(() => expect(stage.question()).not.toBeNull());
    stage.session.answerLeave('discard');
    expect(await making).toEqual({ ok: true });
    expect(stage.open().schemaId).toBe(await created(stage));
    expect(await stage.w.get(SCHEMA_X.file)).toBe(sheet);
    expect(await jsonAt(stage, XC)).toEqual(doc);
  });
});

describe('a save begins while they are written', () => {
  it.each<[string, boolean, (stage: Stage) => Promise<unknown>]>([
    ['"Save"', false, (stage) => stage.save()],
    ['the autosave', true, async () => {}],
  ])(
    'a field is edited meanwhile, then %s: their order holds, the last edit is on the disk',
    async (_l, autosave, go) => {
      const stage = await edited({ autosave });

      await takeOut(stage, [XC]);
      const gate = park(stage, XC);
      const renaming = stage.session.rename(SCHEMA_Z.id, 'New');

      await parkedIn(gate, renaming);
      stage.retitle('second');
      const saving = go(stage);

      if (autosave) {
        await new Promise((resolve) => setTimeout(resolve, 1200));
      }

      expect(stage.status()).toBe('saving');
      // the second write has not begun: they go one after the other
      expect(writesOf(stage, XC)).toBe(1);
      gate.go();
      await Promise.all([renaming, saving]);
      await until(() => expect(stage.status()).toBe('saved'));
      expect(writesOf(stage, XC)).toBe(2);
      expect(await stage.titleOnDisk()).toBe('second');
      expect(await stage.copies()).toEqual([]);
      // the file is its own again: the next write does not read it
      const from = stage.st.log.length;

      stage.retitle('third');
      await stage.save();
      expect(stage.calls(from)).not.toContain(`readBytes ${XC}`);
      expect(await stage.titleOnDisk()).toBe('third');
    },
  );

  it('a field is edited meanwhile and the first write is refused: not saved until the edit is there', async () => {
    const stage = await edited();

    await takeOut(stage, [XC]);
    const gate = park(stage, XC);
    const renaming = stage.session.rename(SCHEMA_Z.id, 'New');

    await parkedIn(gate, renaming);
    stage.retitle('second');
    stage.st.break('writeText', XC);
    const saving = stage.save();

    gate.go();
    await Promise.all([renaming, saving]);
    expect(stage.status()).toBe('error');
    expect(await stage.w.has(XC)).toBe(false);
    stage.st.mend();
    await stage.w.put(XC, mine('theirs'));
    await stage.save();
    saved(stage);
    expect(await stage.titleOnDisk()).toBe('second');
    const copies = await stage.copies();

    expect(await Promise.all(copies.map((copy) => stage.w.get(`schemas/${copy}`)))).toEqual([
      mine('theirs'),
    ]);
  });

  it('the sheet is being saved when Z is renamed: the entry comes back once, with the contracts', async () => {
    const stage = await edited();

    await takeOut(stage, [XC]);
    stage.move(40);
    const gate = park(stage, SCHEMA_X.file);
    const saving = stage.save();

    await parkedIn(gate, saving);
    const renaming = stage.session.rename(SCHEMA_Z.id, 'New');

    gate.go();
    await Promise.all([saving, renaming]);
    saved(stage);
    expect((await stage.nodeOnDisk()).x).toBe(40);
    expect(await jsonAt(stage, XC)).toEqual(docOf(stage));
    expect(writesOf(stage, XC)).toBe(1);
    expect(await pairAt(stage, SCHEMA_X.file)).toEqual(FORWARD);
  });
});

describe('nothing to bring: not a call more', () => {
  it.each<[string, () => Promise<Stage>]>([
    ['the view was never opened', () => createStage()],
    [
      'the contracts have an unsaved edit',
      async () => {
        const stage = await edited();

        stage.retitle('unsaved');

        return stage;
      },
    ],
  ])('%s: the rename of Z writes no contracts of X', async (_l, make) => {
    const stage = await make();

    await takeOut(stage, [XC]);
    const from = stage.st.log.length;

    await stage.session.rename(SCHEMA_Z.id, 'New');
    expect(await stage.w.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    expect(stage.calls(from).filter((call) => call.endsWith(XC))).toEqual([]);
  });

  it('the unsaved edit goes with the next save', async () => {
    const stage = await edited();

    stage.retitle('unsaved');
    await takeOut(stage, [XC]);
    await stage.session.rename(SCHEMA_Z.id, 'New');
    expect(stage.open().persistence.hasSettledContracts()).toBe(false);
    await stage.save();
    saved(stage);
    expect(await stage.titleOnDisk()).toBe('unsaved');
  });
});

describe('the view of the contracts is left while they are written', () => {
  it('a document with a step in the history is held: nothing is lost', async () => {
    const stage = await edited();

    await takeOut(stage, [XC]);
    const gate = park(stage, XC);
    const renaming = stage.session.rename(SCHEMA_Z.id, 'New');

    await parkedIn(gate, renaming);
    stage.open().contracts.leave();
    stage.st.break('writeText', XC);
    gate.go();
    await renaming;
    expect(stage.status()).toBe('error');
    stage.st.mend();
    await stage.save();
    saved(stage);
    expect(await stage.titleOnDisk()).toBe('loaded');
  });

  it('a document that was only read is held too: refused, it stays unsaved, and the next save writes it', async () => {
    const stage = await createStage();

    await stage.open().contracts.enter();
    const doc = docOf(stage);

    await takeOut(stage, [XC]);
    const gate = park(stage, XC);
    const renaming = stage.session.rename(SCHEMA_Z.id, 'New');

    await parkedIn(gate, renaming);
    stage.open().contracts.leave();
    stage.st.break('writeText', XC);
    gate.go();
    await renaming;
    expect(await stage.w.has(XC)).toBe(false);
    expect(await stage.w.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    expect(docOf(stage)).toEqual(doc);
    expect(stage.status()).toBe('error');
    stage.st.mend();
    const from = stage.st.log.length;

    await stage.save();
    saved(stage);
    expect(await jsonAt(stage, XC)).toEqual(doc);
    expect(writesOf(stage, SCHEMA_X.file, from)).toBe(0);
  });
});
