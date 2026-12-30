// @vitest-environment node
// SSD-798, stage B (tester), the storage: what a write of the contracts does when the schema is gone from the project
// (G-26, G-29), when the window has no edits of its own (`isUntouched`, G-28), and when the former bytes are put back
// in the middle of it: S-44 and S-46 of the ticket. The files are read past the application.
import { describe, expect, it } from 'vitest';
import type { ContractsBase } from '@/common/types/storage/contracts';
import { saveContracts } from '@/storage/projects';
import { X, Z, at, contractsOf, memoryWorld, schemaOf, text, without } from './support';
import type { Window, World } from './support';

const XC = 'schemas/x.contracts.json';
const NEWER = text({ ...contractsOf(X.id), formatVersion: 99 });
const UNTOUCHED: ContractsBase = { kind: 'unsure', isUntouched: true };
const dropEntry = (w: World) => w.edit((all) => all.filter((e) => e.id !== X.id));
const setup = async () => {
  const w = await memoryWorld();
  const one = await w.open();

  return { w, one };
};

const copies = async (w: World) =>
  Promise.all(
    (await w.names()).filter((n) => n.endsWith('.bak.json')).map((n) => w.get(`schemas/${n}`)),
  );
const writes = (one: Window, w: World) =>
  one.st.log.filter((c) => /^(write|remove)/.test(c.op)).map((c) => c.path.slice(w.dir.length + 1));
const pathIn = async (w: World) =>
  (JSON.parse(await w.get(XC)) as { edges: { e_1: { path: string }[] } }).edges.e_1[0]!.path;

describe('G-26 the entry and x.json are gone', () => {
  it('the contracts of X lie there: they are written alone, and the answer says so', async () => {
    const { w, one } = await setup();

    await dropEntry(w);
    await w.remove(X.file);
    const before = await w.snap();
    const project = one.project;
    const r = await one.contracts(X.id, '/edit');

    expect(r).toMatchObject({ ok: true, isLost: true, value: { aside: null } });
    expect(r).not.toHaveProperty('restored');
    expect(one.project).toEqual(project);
    expect(writes(one, w)).toEqual([XC]);
    expect(await pathIn(w)).toBe('/edit');
    expect(without(await w.snap(), XC)).toEqual(without(before, XC));
  });

  it.each<[string, string | null, string, true | undefined]>([
    ['nothing', null, 'schema_not_found', true],
    ['the contracts of Z', text(contractsOf(Z.id)), 'schema_not_found', true],
    ['contracts of a gone schema', text(contractsOf('sch_gone')), 'schema_not_found', true],
    ['not JSON', '<<<<<<< HEAD', 'schema_not_found', true],
    ['the contracts of X of a newer version', NEWER, 'newer_version', undefined],
  ])('%s lies there: refused, the disk is as it was', async (_label, there, code, lost) => {
    const { w, one } = await setup();

    await dropEntry(w);
    await w.remove(X.file);

    if (there === null) {
      await w.remove(XC);
    } else {
      await w.put(XC, there);
    }

    const before = await w.snap();
    const r = await one.contracts(X.id, '/edit');

    expect(r).toMatchObject({ ok: false, error: { code }, isWritten: false, aside: null });
    expect((r as { error: { isSchemaLost?: true } }).error.isSchemaLost).toBe(lost);
    expect(await w.snap()).toEqual(before);
  });

  it('the file cannot be read: refused as `io`, nothing is written', async () => {
    const { w, one } = await setup();

    await dropEntry(w);
    await w.remove(X.file);
    one.st.break('readBytes', XC);
    one.st.break('readText', XC);
    const before = await w.snap();

    expect(await one.contracts(X.id, '/edit')).toMatchObject({ ok: false, error: { code: 'io' } });
    expect(await w.snap()).toEqual(before);
  });

  it('"Start over" has no such exception', async () => {
    const { w, one } = await setup();

    await dropEntry(w);
    await w.remove(X.file);
    const before = await w.snap();

    expect(await one.startOver(X.id)).toMatchObject({
      ok: false,
      error: { code: 'schema_not_found', isSchemaLost: true },
    });
    expect(await w.snap()).toEqual(before);
  });
});

describe('G-29 the entry is gone and x.json does not say whose it is', () => {
  it.each([
    ['contracts', (one: Window) => one.contracts(X.id, '/edit')],
    ['start over', (one: Window) => one.startOver(X.id)],
  ] as const)(
    '%s: refused as a schema that is gone, no entry comes back to it',
    async (_l, act) => {
      for (const junk of ['<<<<<<< HEAD', '', '{"id":7}', text(schemaOf('sch_\uFFFD', 'x'))]) {
        const { w, one } = await setup();

        await dropEntry(w);
        await w.put(X.file, junk);
        const before = await w.snap();

        expect(await act(one)).toMatchObject({
          ok: false,
          error: { code: 'schema_not_found', isSchemaLost: true },
          isWritten: false,
        });
        expect(await w.snap()).toEqual(before);
      }
    },
  );
});

describe('G-28 the window has no edits of the contracts (`untouched`)', () => {
  const same = contractsOf(X.id);

  it('an equal file, the entry is there: not a write', async () => {
    const { w, one } = await setup();

    await w.put(XC, JSON.stringify(same));
    const before = await w.snap();
    const r = await saveContracts(
      { adapter: one.st, project: one.project },
      { schemaId: X.id, doc: same, base: UNTOUCHED },
      at,
    );

    expect(r).toMatchObject({ ok: true, value: { aside: null } });
    expect(r).not.toHaveProperty('isLost');
    expect(writes(one, w)).toEqual([]);
    expect(await w.snap()).toEqual(before);
  });
  it('an equal file, X is gone with x.json: not a write, and the answer says that X is gone', async () => {
    const { w, one } = await setup();

    await dropEntry(w);
    await w.remove(X.file);
    const r = await saveContracts(
      { adapter: one.st, project: one.project },
      { schemaId: X.id, doc: same, base: UNTOUCHED },
      at,
    );

    expect(r).toMatchObject({ ok: true, isLost: true });
    expect(writes(one, w)).toEqual([]);
  });
  it('an equal file, only the entry is gone: the entry comes back', async () => {
    const { w, one } = await setup();

    await dropEntry(w);
    const r = await saveContracts(
      { adapter: one.st, project: one.project },
      { schemaId: X.id, doc: same, base: UNTOUCHED },
      at,
    );

    expect(r).toMatchObject({ ok: true, restored: [X.id], value: { aside: null } });
    expect(await w.fileOf(X.id)).toBe(X.file);
    expect(await copies(w)).toEqual([]);
  });
  it.each<[string, ContractsBase, string[]]>([
    ['untouched', UNTOUCHED, ['/theirs']],
    ['edited here', { kind: 'unsure' }, []],
  ])('a file of X that says otherwise, %s: %j', async (_l, base, kept) => {
    const { w, one } = await setup();
    const theirs = text(contractsOf(X.id, '/theirs'));

    await w.put(XC, theirs);
    const r = await saveContracts(
      { adapter: one.st, project: one.project },
      { schemaId: X.id, doc: same, base },
      at,
    );

    expect(r.ok).toBe(true);
    expect(JSON.parse(await w.get(XC))).toEqual(same);
    expect(await copies(w)).toEqual(kept.map((path) => text(contractsOf(X.id, path))));
  });
  it.each<[string, string, string]>([
    ['of the live Z', text(contractsOf(Z.id)), 'schema_mismatch'],
    ['of X of a newer version', NEWER, 'newer_version'],
  ])('a file %s: refused, whole', async (_l, there, code) => {
    const { w, one } = await setup();

    await w.put(XC, there);
    const before = await w.snap();
    const r = await saveContracts(
      { adapter: one.st, project: one.project },
      { schemaId: X.id, doc: same, base: UNTOUCHED },
      at,
    );

    expect(r).toMatchObject({ ok: false, error: { code }, isWritten: false });
    expect(await w.snap()).toEqual(before);
  });
});

describe('S-44 the former file of X itself is put where the written one lay (G-42)', () => {
  const swapped = async (there: string, act: (one: Window) => Promise<unknown>) => {
    const { w, one } = await setup();

    one.st.before('readText', 'project.json', 2, async () => {
      await dropEntry(w);
      await w.put(XC, there);
    });

    return { w, r: await act(one) };
  };

  const OLD = text(contractsOf(X.id));

  it('the former contracts: written again, the entry is back, no copies', async () => {
    const { w, r } = await swapped(OLD, (one) => one.contracts(X.id, '/edit'));

    expect(r).toMatchObject({ ok: true, restored: [X.id] });
    expect(await pathIn(w)).toBe('/edit');
    expect(await w.fileOf(X.id)).toBe(X.file);
    expect(await copies(w)).toEqual([]);
  });
  it('a newer version: refused, whole, no entry', async () => {
    const { w, r } = await swapped(NEWER, (one) => one.contracts(X.id, '/edit'));

    expect(r).toMatchObject({ ok: false, error: { code: 'newer_version' }, isWritten: false });
    expect(await w.get(XC)).toBe(NEWER);
    expect(await w.fileOf(X.id)).toBeUndefined();
  });
  it('"Start over": the empty file lies there in the end, one copy of the same bytes', async () => {
    const { w, r } = await swapped(OLD, (one) => one.startOver(X.id));

    expect(r).toMatchObject({ ok: true });
    expect(JSON.parse(await w.get(XC))).toMatchObject({ schemaId: X.id, edges: {} });
    expect(await copies(w)).toEqual([OLD]);
  });
});

it.each<[string, string]>([
  ['the same bytes', '{oops'],
  ['other bytes', '{oops, again'],
])('S-46 the repeat finds %s that the first pass copied (G-44)', async (_label, back) => {
  const { w, one } = await setup();

  await w.put(XC, '{oops');
  one.st.before('readText', 'project.json', 2, async () => {
    await dropEntry(w);
    await w.put(XC, back);
  });
  const r = await one.contracts(X.id, '/edit', { kind: 'absent' });
  const all = await copies(w);

  expect(all.sort()).toEqual([...new Set(['{oops', back])].sort());
  expect(r).toMatchObject({ ok: true });
  const { aside } = (r as { value: { aside: string } }).value;

  expect(await w.inner.readText(aside)).toBe('{oops');
  expect(await pathIn(w)).toBe('/edit');
});
