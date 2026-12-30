// @vitest-environment node
// SSD-798, stage B (tester), through the session: another action brought the entry of the open X back to project.json,
// and its loaded contracts go beside it at once, by a write of their own (FR-25, G-41, K-8, K-9): S-39 of the ticket,
// what happens when that write is refused, and what the writer of the session does meanwhile.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { X, Z, contractsOf, text } from '@tests/storage/stale-project/support';
import { XC, edited, stage, until } from './stage';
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

const saved = (s: Stage) => {
  expect(s.error()).toBeUndefined();
  expect(s.status()).toBe('saved');
  expect(s.open().persistence.hasUnsavedChanges()).toBe(false);
};

const ACTS: Record<string, (s: Stage) => Promise<unknown>> = {
  'renames X': (s) => s.session.rename(X.id, 'New'),
  'renames Z': (s) => s.session.rename(Z.id, 'New'),
  'removes Z': (s) => s.session.remove(Z.id),
  'creates a schema': (s) => s.session.create('New'),
};
const names = Object.keys(ACTS);
const created = async (s: Stage) => (await s.w.entries()).find((e) => e.name === 'New')?.id;

describe.each([false, true])('S-39 the entry of X is brought back, autosave %s', (autosave) => {
  it.each(names)('the user %s: the contracts of the window lie beside it', async (name) => {
    const s = await edited({ autosave });
    const doc = docOf(s);

    await takeOut(s, [XC]);
    expect(await ACTS[name]!(s)).toEqual({ ok: true });
    expect(await s.w.fileOf(X.id)).toBe(X.file);
    expect(await jsonAt(s, XC)).toEqual(doc);
    saved(s);
    expect(s.open().schemaId).toBe(name === 'creates a schema' ? await created(s) : X.id);
    expect(await s.copies()).toEqual([]);
    // one write of them, and none of x.json but by its own rename
    expect(writesOf(s, XC)).toBe(1);
    expect(writesOf(s, X.file)).toBe(name === 'renames X' ? 1 : 0);
    const { st, project } = await s.w.open();
    const { loadContracts } = await import('@/storage/projects');

    expect(await loadContracts({ adapter: st, project }, X.id)).toMatchObject({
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
        const s = await edited();

        await s.dropEntry();

        if (changed) {
          await s.w.put(XC, mine('theirs'));
        }

        const before = await s.w.get(XC);

        await ACTS[name]!(s);
        expect(writesOf(s, XC)).toBe(changed ? 1 : 0);
        const copies = await s.copies();

        expect(await Promise.all(copies.map((n) => s.w.get(`schemas/${n}`)))).toEqual(
          changed ? [before] : [],
        );
        expect(await s.titleOnDisk()).toBe('loaded');
      }
    },
  );

  it.each<[string, string, string]>([
    ['the live Z', text(contractsOf(Z.id, '/put there')), 'schema_mismatch'],
    ['X of a newer version', mine('later', { formatVersion: 99 }), 'newer_version'],
  ])('the file is of %s: whole, X stays open with the reason', async (_l, there, code) => {
    const s = await edited();

    await s.dropEntry();
    await s.w.put(XC, there);
    expect(await s.session.create('New')).toEqual({ ok: true });
    expect(await s.w.get(XC)).toBe(there);
    expect(await s.copies()).toEqual([]);
    expect(s.open().schemaId).toBe(X.id);
    expect(s.status()).toBe('error');
    expect(s.error()).toMatchObject({ code });
  });
});

describe('the contracts are refused (K-8)', () => {
  it.each(names)(
    'the user %s: X stays open, unsaved, with the reason, and nothing is a half',
    async (name) => {
      const s = await edited();
      const session = s.open();

      await takeOut(s, [XC]);
      s.st.break('writeText', XC);
      expect(await ACTS[name]!(s)).toEqual({ ok: true });
      expect(s.open()).toBe(session);
      expect(s.status()).toBe('error');
      expect(s.error()).toMatchObject({ code: 'io', path: s.w.path(XC) });
      expect(await s.w.fileOf(X.id)).toBe(X.file);

      if (name === 'creates a schema') {
        const id = await created(s);

        expect(id).toBeDefined();
        expect(s.session.getSnapshot().project.manifest.schemas.map((e) => e.id)).toContain(id);
      }

      expect((await s.leave()).hasHalfSavedLink ?? false).toBe(false);
      await cancelQuestion(s);
      s.st.mend();
      const from = s.st.log.length;

      await s.save();
      saved(s);
      expect(await jsonAt(s, XC)).toEqual(docOf(s));
      expect(writesOf(s, X.file, from)).toBe(0);
    },
  );

  it('they are written at the second attempt: the new schema opens as usual', async () => {
    const s = await edited();
    const doc = docOf(s);

    await takeOut(s, [XC]);
    s.st.before('writeText', XC, 1, () => {
      s.st.break('writeText', XC);
      s.st.before('readText', MANIFEST, 1, () => s.st.mend());
    });
    expect(await s.session.create('New')).toEqual({ ok: true });
    expect(writesOf(s, XC)).toBe(2);
    expect(await jsonAt(s, XC)).toEqual(doc);
    expect(s.open().schemaId).toBe(await created(s));
    saved(s);
  });

  it('after "Don’t save" of the sheet: the new schema is made, X stays with both edits unsaved, then is saved', async () => {
    const s = await edited();
    const sheet = await s.w.get(X.file);

    await takeOut(s, [XC]);
    s.st.break('writeText', XC);
    s.move(40);
    const making = s.session.create('New');

    await until(() => expect(s.question()).not.toBeNull());
    s.session.answerLeave('discard');
    expect(await making).toEqual({ ok: true });
    expect(await created(s)).toBeDefined();
    expect(s.open().schemaId).toBe(X.id);
    expect(s.status()).toBe('error');
    expect(s.error()).toMatchObject({ code: 'io', path: s.w.path(XC) });
    expect(s.open().persistence.hasUnsavedChanges()).toBe(true);
    expect(s.open().persistence.hasSettledContracts()).toBe(false);
    // the answer holds: the sheet was not written
    expect(await s.w.get(X.file)).toBe(sheet);
    // and the hold of the answer is off: the next save writes both
    s.st.mend();
    await s.save();
    saved(s);
    expect((await s.nodeOnDisk()).x).toBe(40);
    expect(await jsonAt(s, XC)).toEqual(docOf(s));
    expect(await s.session.create('New 2')).toEqual({ ok: true });
    expect(s.open().schemaId).not.toBe(X.id);
  });

  it('after "Don’t save" of the sheet, and they are written: the sheet is not, the new schema opens', async () => {
    const s = await edited();
    const sheet = await s.w.get(X.file);
    const doc = docOf(s);

    await takeOut(s, [XC]);
    s.move(40);
    const making = s.session.create('New');

    await until(() => expect(s.question()).not.toBeNull());
    s.session.answerLeave('discard');
    expect(await making).toEqual({ ok: true });
    expect(s.open().schemaId).toBe(await created(s));
    expect(await s.w.get(X.file)).toBe(sheet);
    expect(await jsonAt(s, XC)).toEqual(doc);
  });
});

describe('a save begins while they are written', () => {
  it.each<[string, boolean, (s: Stage) => Promise<unknown>]>([
    ['"Save"', false, (s) => s.save()],
    ['the autosave', true, async () => {}],
  ])(
    'a field is edited meanwhile, then %s: their order holds, the last edit is on the disk',
    async (_l, autosave, go) => {
      const s = await edited({ autosave });

      await takeOut(s, [XC]);
      const gate = park(s, XC);
      const renaming = s.session.rename(Z.id, 'New');

      await parkedIn(gate, renaming);
      s.retitle('second');
      const saving = go(s);

      if (autosave) {
        await new Promise((resolve) => setTimeout(resolve, 1200));
      }

      expect(s.status()).toBe('saving');
      // the second write has not begun: they go one after the other
      expect(writesOf(s, XC)).toBe(1);
      gate.go();
      await Promise.all([renaming, saving]);
      await until(() => expect(s.status()).toBe('saved'));
      expect(writesOf(s, XC)).toBe(2);
      expect(await s.titleOnDisk()).toBe('second');
      expect(await s.copies()).toEqual([]);
      // the file is its own again: the next write does not read it
      const from = s.st.log.length;

      s.retitle('third');
      await s.save();
      expect(s.calls(from)).not.toContain(`readBytes ${XC}`);
      expect(await s.titleOnDisk()).toBe('third');
    },
  );

  it('a field is edited meanwhile and the first write is refused: not saved until the edit is there', async () => {
    const s = await edited();

    await takeOut(s, [XC]);
    const gate = park(s, XC);
    const renaming = s.session.rename(Z.id, 'New');

    await parkedIn(gate, renaming);
    s.retitle('second');
    s.st.break('writeText', XC);
    const saving = s.save();

    gate.go();
    await Promise.all([renaming, saving]);
    expect(s.status()).toBe('error');
    expect(await s.w.has(XC)).toBe(false);
    s.st.mend();
    await s.w.put(XC, mine('theirs'));
    await s.save();
    saved(s);
    expect(await s.titleOnDisk()).toBe('second');
    const copies = await s.copies();

    expect(await Promise.all(copies.map((n) => s.w.get(`schemas/${n}`)))).toEqual([mine('theirs')]);
  });

  it('the sheet is being saved when Z is renamed: the entry comes back once, with the contracts', async () => {
    const s = await edited();

    await takeOut(s, [XC]);
    s.move(40);
    const gate = park(s, X.file);
    const saving = s.save();

    await parkedIn(gate, saving);
    const renaming = s.session.rename(Z.id, 'New');

    gate.go();
    await Promise.all([saving, renaming]);
    saved(s);
    expect((await s.nodeOnDisk()).x).toBe(40);
    expect(await jsonAt(s, XC)).toEqual(docOf(s));
    expect(writesOf(s, XC)).toBe(1);
    expect(await pairAt(s, X.file)).toEqual(FORWARD);
  });
});

describe('nothing to bring: not a call more', () => {
  it.each<[string, () => Promise<Stage>]>([
    ['the view was never opened', () => stage()],
    [
      'the contracts have an unsaved edit',
      async () => {
        const s = await edited();

        s.retitle('unsaved');

        return s;
      },
    ],
  ])('%s: the rename of Z writes no contracts of X', async (_l, make) => {
    const s = await make();

    await takeOut(s, [XC]);
    const from = s.st.log.length;

    await s.session.rename(Z.id, 'New');
    expect(await s.w.fileOf(X.id)).toBe(X.file);
    expect(s.calls(from).filter((c) => c.endsWith(XC))).toEqual([]);
  });

  it('the unsaved edit goes with the next save', async () => {
    const s = await edited();

    s.retitle('unsaved');
    await takeOut(s, [XC]);
    await s.session.rename(Z.id, 'New');
    expect(s.open().persistence.hasSettledContracts()).toBe(false);
    await s.save();
    saved(s);
    expect(await s.titleOnDisk()).toBe('unsaved');
  });
});

describe('the view of the contracts is left while they are written', () => {
  it('a document with a step in the history is held: nothing is lost', async () => {
    const s = await edited();

    await takeOut(s, [XC]);
    const gate = park(s, XC);
    const renaming = s.session.rename(Z.id, 'New');

    await parkedIn(gate, renaming);
    s.open().contracts.leave();
    s.st.break('writeText', XC);
    gate.go();
    await renaming;
    expect(s.status()).toBe('error');
    s.st.mend();
    await s.save();
    saved(s);
    expect(await s.titleOnDisk()).toBe('loaded');
  });

  it('a document that was only read is held too: refused, it stays unsaved, and the next save writes it', async () => {
    const s = await stage();

    await s.open().contracts.enter();
    const doc = docOf(s);

    await takeOut(s, [XC]);
    const gate = park(s, XC);
    const renaming = s.session.rename(Z.id, 'New');

    await parkedIn(gate, renaming);
    s.open().contracts.leave();
    s.st.break('writeText', XC);
    gate.go();
    await renaming;
    expect(await s.w.has(XC)).toBe(false);
    expect(await s.w.fileOf(X.id)).toBe(X.file);
    expect(docOf(s)).toEqual(doc);
    expect(s.status()).toBe('error');
    s.st.mend();
    const from = s.st.log.length;

    await s.save();
    saved(s);
    expect(await jsonAt(s, XC)).toEqual(doc);
    expect(writesOf(s, X.file, from)).toBe(0);
  });
});
