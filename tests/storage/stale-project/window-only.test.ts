// @vitest-environment node
// SSD-789, part 1 (tester): what the window keeps in its own list and project.json does not have (FR-8), and which files
// a deletion removes (FR-9, S-32). "Namesake": window 2 deleted X and made Y, which has x.json.
import { expect, it } from 'vitest';
import {
  A,
  B,
  D,
  OF_Y,
  X,
  Z,
  memoryWorld,
  namesake,
  ok,
  part,
  schemaOf,
  contractsOf,
  text,
  without,
} from './support';
import type { Window, World } from './support';

const listOf = (one: Window) => one.project.manifest.schemas.map((e) => [e.id, e.file]);
const TWO = 'schemas/x-2.json';

/** Window 1 has X only in its list: Y has the path of X, window 1 wrote project.json once. */
async function kept(): Promise<{ w: World; one: Window; y: string; two: Window }> {
  const w = await memoryWorld();
  const one = await w.open();
  const { y, two } = await namesake(w);

  ok(await one.save(Z.id, 'z 0'));

  return { w, one, y, two };
}

it('the list does not grow and the name does not change, whatever the window does next', async () => {
  const { w, one, y } = await kept();
  const list = listOf(one);

  expect(new Map(list as [string, string][])).toEqual(
    new Map([
      [Z.id, Z.file],
      [y, X.file],
      [X.id, TWO],
    ]),
  );

  for (let i = 1; i <= 5; i += 1) {
    ok(await one.save(Z.id, `z ${i}`));
    ok(await one.rename(Z.id, `z name ${i}`));
    ok(await one.contracts(Z.id, `/z/${i}`));
    ok(await one.save(y, `y ${i}`));
    expect(listOf(one)).toEqual(list);
    expect((await w.places()).map(([id]) => id).sort()).toEqual([y, Z.id].sort());
  }

  expect(await w.has(TWO)).toBe(false);
  await w.healthy();
});

it('opened, it says that there is no file; its contracts are absent; a new schema takes another name', async () => {
  const { w, one } = await kept();

  expect(await one.load(X.id)).toMatchObject({ ok: false, error: { code: 'not_found' } });
  expect(ok(await one.loadContracts(X.id))).toEqual({ kind: 'absent' });
  const { schema } = ok(await one.create('x'));

  expect(await w.fileOf(schema.id)).toBe('schemas/x-3.json');
  ok(await one.save(X.id, 'edit'));
  expect(await w.fileOf(X.id)).toBe(TWO);
  await w.healthy();
});

it('deleted from the list, it touches no file and is gone from it', async () => {
  const { w, one, y } = await kept();
  const before = await w.snap();

  ok(await one.drop(X.id));
  expect(without(await w.snap(), 'project.json')).toEqual(without(before, 'project.json'));
  expect(listOf(one).map(([id]) => id)).toEqual((await w.places()).map(([id]) => id));
  expect((await w.places()).map(([id]) => id).sort()).toEqual([y, Z.id].sort());
  expect(await one.save(X.id, 'late')).toMatchObject({
    ok: false,
    error: { code: 'schema_not_found' },
  });
});

it('another schema takes the name kept for it: the list never has two entries of one file', async () => {
  const { w, one, two } = await kept();
  const other = ok(await two.create('x')).schema.id;

  expect(await w.fileOf(other)).toBe(TWO);
  ok(await one.save(Z.id, 'z 1'));
  const files = listOf(one).map(([, file]) => file);

  expect(new Set(files).size).toBe(files.length);
  expect(files).toHaveLength(4);
  const before = await w.snap();

  ok(await one.save(X.id, 'edit'));
  const mine = (await w.fileOf(X.id))!;

  expect([...OF_Y, TWO]).not.toContain(mine);
  expect(part(await w.snap(), [...OF_Y, TWO])).toEqual(part(before, [...OF_Y, TWO]));
  await w.healthy();
  expect(await w.markIn(X.id)).toBe('edit');
});

it('two lost schemas of one name get different names', async () => {
  const w = await memoryWorld([X, { id: 'sch_q', name: 'x', file: TWO }, Z]);
  const one = await w.open();
  const two = await w.open();

  for (const id of [X.id, 'sch_q']) {
    ok(await two.drop(id));
  }

  for (let i = 0; i < 2; i += 1) {
    ok(await two.create('x'));
  }

  ok(await one.save(Z.id, 'z'));
  const files = listOf(one).map(([, file]) => file);

  expect(new Set(files).size).toBe(5);
  ok(await one.save(X.id, 'edit x'));
  ok(await one.save('sch_q', 'edit q'));
  expect((await w.healthy()).manifest.schemas).toHaveLength(5);
  expect(await w.markIn(X.id)).toBe('edit x');
  expect(await w.markIn('sch_q')).toBe('edit q');
});

it('a deletion by the path of the disk spares the file of a schema that only this window knows', async () => {
  // project.json was corrected so that A names the file of B, and the entry of B was dropped
  const w = await memoryWorld([A, B, D]);
  const one = await w.open();

  await w.edit((all) =>
    all.filter((e) => e.id !== B.id).map((e) => (e.id === A.id ? { ...e, file: B.file } : e)),
  );
  const before = await w.snap();

  ok(await one.drop(A.id));
  const ofB = [B.file, 'schemas/b.contracts.json'];

  expect(part(await w.snap(), ofB)).toEqual(part(before, ofB));
  expect(await w.places()).toEqual([
    [D.id, D.file],
    [B.id, B.file],
  ]);
  await w.healthy();
});

it('a deletion by the path of the disk does not touch what lies under the old path of the copy', async () => {
  const w = await memoryWorld([A, D]);
  const one = await w.open();

  await w.move(A.file, 'schemas/moved.json');
  await w.move('schemas/a.contracts.json', 'schemas/moved.contracts.json');
  await w.edit((all) => [
    ...all.map((e) => (e.id === A.id ? { ...e, file: 'schemas/moved.json' } : e)),
    { id: 'sch_n', file: A.file, name: 'n' },
  ]);
  await w.put(A.file, text(schemaOf('sch_n', 'n')));
  await w.put('schemas/a.contracts.json', text(contractsOf('sch_n')));
  const before = await w.snap();

  ok(await one.drop(A.id));
  const after = await w.snap();

  expect(without(after, 'project.json')).toEqual(
    without(before, 'project.json', 'schemas/moved.json', 'schemas/moved.contracts.json'),
  );
  await w.healthy();
});

it('a lost entry of another schema with a path outside schemas/ comes back and nothing out there is read', async () => {
  const w = await memoryWorld([A, D]);

  await w.edit((all) =>
    all.map((e) => (e.id === D.id ? { ...e, file: 'schemas/../../secret.json' } : e)),
  );
  const one = await w.open();

  await w.edit((all) => all.filter((e) => e.id !== D.id));
  ok(await one.save(A.id, 'edit'));
  expect(await w.fileOf(D.id)).toBe('schemas/../../secret.json');
  expect(one.st.log.filter((c) => c.path.includes('secret'))).toEqual([]);
});

it('two lost schemas whose files have one name in two folders get different names', async () => {
  const w = await memoryWorld([X, { id: 'sch_q', name: 'q', file: 'schemas/sub/x.json' }, Z]);
  const one = await w.open();

  await w.edit((all) => all.map((e) => (e.id === Z.id ? e : { ...e, id: `${e.id}_new` })));
  ok(await one.save(Z.id, 'z'));
  const files = listOf(one).map(([, file]) => file);

  expect(files).toHaveLength(5);
  expect(new Set(files).size).toBe(5);
});

it('two lost entries never come back with one file: the path of A was corrected onto the file of B', async () => {
  const w = await memoryWorld([A, B, Z]);
  const one = await w.open();

  // another window: B is out of project.json, A lies at the path of B, the file there is cut
  await w.edit((all) =>
    all.filter((e) => e.id !== B.id).map((e) => (e.id === A.id ? { ...e, file: B.file } : e)),
  );
  await w.put(B.file, '{');
  one.st.before('readText', 'project.json', 2, () =>
    w.edit((all) => all.filter((e) => e.id !== A.id)),
  );
  await one.contracts(A.id, '/edit');
  const files = (await w.entries()).map((e) => e.file);

  expect(new Set(files).size).toBe(files.length);
  expect(files).toContain(B.file);
});

it('a new schema takes no name an entry has in a folder of schemas/ either, as before', async () => {
  const w = await memoryWorld([{ id: 'sch_q', name: 'q', file: 'schemas/sub/x.json' }, Z]);
  const one = await w.open();

  ok(await one.create('x'));
  expect((await w.entries()).map((e) => e.file)).toContain('schemas/x-2.json');
});
