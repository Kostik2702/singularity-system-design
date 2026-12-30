// @vitest-environment node
// SSD-877 (tester) on a real disk: the name of the id and the pair of files that one save puts where there was none.
// The other program works through `fs`, and what is left is read through `fs`. No name differs from another by case
// alone, so the disk may tell cases apart or not.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { loadContracts, loadSchema, openProject } from '@/storage/projects';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';
import { Tap, X, Z, contractsOf, makeWorld, markOf, namesake, ok, schemaOf, text } from './support';

const roots: string[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await fs.rm(root, { recursive: true, force: true });
  }
});

async function world() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ssd-877-')));

  roots.push(root);
  const w = await makeWorld(new NodeFsAdapter(), root, [X, Z]);
  const at = (rel: string) => path.join(w.dir, rel);

  return { w, at, listed: async () => (await fs.readdir(at('schemas'))).sort() };
}

async function anew(dir: string) {
  const tap = new Tap(new NodeFsAdapter());
  const project = ok(await openProject(tap, dir));

  return {
    schema: ok(await loadSchema(tap, project, X.id)),
    contracts: ok(await loadContracts({ adapter: tap, project }, X.id)),
  };
}

it.each([false, true])(
  'Y has x.json, the folder is not read: X is saved under its own name (a third lies there: %s)',
  async (third) => {
    const { w, at, listed } = await world();
    const one = await w.open();

    await namesake(w);
    const there = [text(schemaOf('sch_third', 'third')), text(contractsOf('sch_third'))];

    if (third) {
      await fs.writeFile(at('schemas/x-sch-x.json'), there[0]!);
      await fs.writeFile(at('schemas/x-sch-x.contracts.json'), there[1]!);
    }

    const yours = [
      await fs.readFile(at(X.file)),
      await fs.readFile(at('schemas/x.contracts.json')),
    ];

    one.st.break('list', 'schemas');
    ok(await one.rename(Z.id, 'New'));
    one.st.mend();
    expect(one.fileOf(X.id)).toBe('schemas/x-sch-x.json');
    ok(await one.save(X.id, 'edit'));
    ok(await one.contracts(X.id, '/edit'));
    const stem = third ? 'x-sch-x-2' : 'x-sch-x';

    expect(await w.fileOf(X.id)).toBe(`schemas/${stem}.json`);
    expect(await listed()).toEqual(
      [
        ...['x', 'x-sch-x', 'z', ...(third ? ['x-sch-x-2'] : [])].flatMap((n) => [
          `${n}.contracts.json`,
          `${n}.json`,
        ]),
      ].sort(),
    );
    expect((await fs.readFile(at(X.file))).equals(yours[0]!)).toBe(true);
    expect((await fs.readFile(at('schemas/x.contracts.json'))).equals(yours[1]!)).toBe(true);

    if (third) {
      expect(await fs.readFile(at('schemas/x-sch-x.json'), 'utf8')).toBe(there[0]);
      expect(await fs.readFile(at('schemas/x-sch-x.contracts.json'), 'utf8')).toBe(there[1]);
    }

    const again = await anew(w.dir);

    expect(markOf(again.schema)).toBe('edit');
    expect(again.contracts).toMatchObject({ doc: { edges: { e_1: [{ path: '/edit' }] } } });
  },
);

it.each([
  ['x.json', ['schemas/x.json']],
  ['both files', ['schemas/x.json', 'schemas/x.contracts.json']],
  ['project.json and both files', ['project.json', 'schemas/x.json', 'schemas/x.contracts.json']],
])('%s erased: the contracts send for the sheet, then the pair is there', async (_l, gone) => {
  const { w, at, listed } = await world();
  const one = await w.open();

  for (const file of gone) {
    await fs.unlink(at(file));
  }

  const first = await one.contracts(X.id, '/edit');

  if (gone.length === 1) {
    expect(first).toMatchObject({ ok: true, isLost: true });
  } else {
    expect(first).toMatchObject({
      ok: false,
      isWritten: false,
      error: { code: 'schema_not_found', isSchemaLost: true },
    });
  }

  const saved = await one.save(X.id, 'edit');

  expect(saved.ok).toBe(true);
  expect((saved as { restored?: string[] }).restored).toContain(X.id);
  expect((saved as { restored?: string[] }).restored).toHaveLength(gone.length === 3 ? 2 : 1);
  ok(await one.contracts(X.id, '/edit'));
  expect(await listed()).toEqual(['x.contracts.json', 'x.json', 'z.contracts.json', 'z.json']);
  const again = await anew(w.dir);

  expect(markOf(again.schema)).toBe('edit');
  expect(again.contracts).toMatchObject({ doc: { edges: { e_1: [{ path: '/edit' }] } } });
});
