// @vitest-environment node
// SSD-789, part 1 (tester): what the window keeps in its own list and project.json does not have (FR-8), and which files
// a deletion removes (FR-9, S-32). "Namesake": window 2 deleted X and made Y, which has x.json.
import { expect, it } from 'vitest';
import {
  SCHEMA_A,
  SCHEMA_B,
  SCHEMA_D,
  OF_Y,
  SCHEMA_X,
  SCHEMA_Z,
  memoryWorld,
  namesake,
  ok,
  part,
  schemaOf,
  contractsOf,
  toJsonText,
  without,
} from './support';
import type { Window, World } from './support';

function listOf(one: Window) {
  return one.project.manifest.schemas.map((entry) => [entry.id, entry.file]);
}

const TWO = 'schemas/x-2.json';

/** Window 1 has X only in its list: Y has the path of X, window 1 wrote project.json once. */
async function kept(): Promise<{ world: World; one: Window; idY: string; two: Window }> {
  const world = await memoryWorld();
  const one = await world.open();
  const { idY, two } = await namesake(world);

  ok(await one.save(SCHEMA_Z.id, 'z 0'));

  return { world, one, idY, two };
}

it('the list does not grow and the name does not change, whatever the window does next', async () => {
  const { world, one, idY } = await kept();
  const list = listOf(one);

  expect(new Map(list as [string, string][])).toEqual(
    new Map([
      [SCHEMA_Z.id, SCHEMA_Z.file],
      [idY, SCHEMA_X.file],
      [SCHEMA_X.id, TWO],
    ]),
  );

  for (let i = 1; i <= 5; i += 1) {
    ok(await one.save(SCHEMA_Z.id, `z ${i}`));
    ok(await one.rename(SCHEMA_Z.id, `z name ${i}`));
    ok(await one.contracts(SCHEMA_Z.id, `/z/${i}`));
    ok(await one.save(idY, `y ${i}`));
    expect(listOf(one)).toEqual(list);
    expect((await world.places()).map(([id]) => id).sort()).toEqual([idY, SCHEMA_Z.id].sort());
  }

  expect(await world.has(TWO)).toBe(false);
  await world.healthy();
});

it('opened, it says that there is no file; its contracts are absent; a new schema takes another name', async () => {
  const { world, one } = await kept();

  expect(await one.load(SCHEMA_X.id)).toMatchObject({ ok: false, error: { code: 'not_found' } });
  expect(ok(await one.loadContracts(SCHEMA_X.id))).toEqual({ kind: 'absent' });
  const { schema } = ok(await one.create('x'));

  expect(await world.fileOf(schema.id)).toBe('schemas/x-3.json');
  ok(await one.save(SCHEMA_X.id, 'edit'));
  expect(await world.fileOf(SCHEMA_X.id)).toBe(TWO);
  await world.healthy();
});

it('deleted from the list, it touches no file and is gone from it', async () => {
  const { world, one, idY } = await kept();
  const before = await world.snap();

  ok(await one.drop(SCHEMA_X.id));
  expect(without(await world.snap(), 'project.json')).toEqual(without(before, 'project.json'));
  expect(listOf(one).map(([id]) => id)).toEqual((await world.places()).map(([id]) => id));
  expect((await world.places()).map(([id]) => id).sort()).toEqual([idY, SCHEMA_Z.id].sort());
  expect(await one.save(SCHEMA_X.id, 'late')).toMatchObject({
    ok: false,
    error: { code: 'schema_not_found' },
  });
});

it('another schema takes the name kept for it: the list never has two entries of one file', async () => {
  const { world, one, two } = await kept();
  const other = ok(await two.create('x')).schema.id;

  expect(await world.fileOf(other)).toBe(TWO);
  ok(await one.save(SCHEMA_Z.id, 'z 1'));
  const files = listOf(one).map(([, file]) => file);

  expect(new Set(files).size).toBe(files.length);
  expect(files).toHaveLength(4);
  const before = await world.snap();

  ok(await one.save(SCHEMA_X.id, 'edit'));
  const mine = (await world.fileOf(SCHEMA_X.id))!;

  expect([...OF_Y, TWO]).not.toContain(mine);
  expect(part(await world.snap(), [...OF_Y, TWO])).toEqual(part(before, [...OF_Y, TWO]));
  await world.healthy();
  expect(await world.markIn(SCHEMA_X.id)).toBe('edit');
});

it('two lost schemas of one name get different names', async () => {
  const world = await memoryWorld([SCHEMA_X, { id: 'sch_q', name: 'x', file: TWO }, SCHEMA_Z]);
  const one = await world.open();
  const two = await world.open();

  for (const id of [SCHEMA_X.id, 'sch_q']) {
    ok(await two.drop(id));
  }

  for (let i = 0; i < 2; i += 1) {
    ok(await two.create('x'));
  }

  ok(await one.save(SCHEMA_Z.id, 'z'));
  const files = listOf(one).map(([, file]) => file);

  expect(new Set(files).size).toBe(5);
  ok(await one.save(SCHEMA_X.id, 'edit x'));
  ok(await one.save('sch_q', 'edit q'));
  expect((await world.healthy()).manifest.schemas).toHaveLength(5);
  expect(await world.markIn(SCHEMA_X.id)).toBe('edit x');
  expect(await world.markIn('sch_q')).toBe('edit q');
});

it('a deletion by the path of the disk spares the file of a schema that only this window knows', async () => {
  // project.json was corrected so that A names the file of B, and the entry of B was dropped
  const world = await memoryWorld([SCHEMA_A, SCHEMA_B, SCHEMA_D]);
  const one = await world.open();

  await world.edit((all) =>
    all
      .filter((entry) => entry.id !== SCHEMA_B.id)
      .map((entry) => (entry.id === SCHEMA_A.id ? { ...entry, file: SCHEMA_B.file } : entry)),
  );
  const before = await world.snap();

  ok(await one.drop(SCHEMA_A.id));
  const ofSchemaB = [SCHEMA_B.file, 'schemas/b.contracts.json'];

  expect(part(await world.snap(), ofSchemaB)).toEqual(part(before, ofSchemaB));
  expect(await world.places()).toEqual([
    [SCHEMA_D.id, SCHEMA_D.file],
    [SCHEMA_B.id, SCHEMA_B.file],
  ]);
  await world.healthy();
});

it('a deletion by the path of the disk does not touch what lies under the old path of the copy', async () => {
  const world = await memoryWorld([SCHEMA_A, SCHEMA_D]);
  const one = await world.open();

  await world.move(SCHEMA_A.file, 'schemas/moved.json');
  await world.move('schemas/a.contracts.json', 'schemas/moved.contracts.json');
  await world.edit((all) => [
    ...all.map((entry) =>
      entry.id === SCHEMA_A.id ? { ...entry, file: 'schemas/moved.json' } : entry,
    ),
    { id: 'sch_n', file: SCHEMA_A.file, name: 'n' },
  ]);
  await world.put(SCHEMA_A.file, toJsonText(schemaOf('sch_n', 'n')));
  await world.put('schemas/a.contracts.json', toJsonText(contractsOf('sch_n')));
  const before = await world.snap();

  ok(await one.drop(SCHEMA_A.id));
  const after = await world.snap();

  expect(without(after, 'project.json')).toEqual(
    without(before, 'project.json', 'schemas/moved.json', 'schemas/moved.contracts.json'),
  );
  await world.healthy();
});

it('a lost entry of another schema with a path outside schemas/ comes back and nothing out there is read', async () => {
  const world = await memoryWorld([SCHEMA_A, SCHEMA_D]);

  await world.edit((all) =>
    all.map((entry) =>
      entry.id === SCHEMA_D.id ? { ...entry, file: 'schemas/../../secret.json' } : entry,
    ),
  );
  const one = await world.open();

  await world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_D.id));
  ok(await one.save(SCHEMA_A.id, 'edit'));
  expect(await world.fileOf(SCHEMA_D.id)).toBe('schemas/../../secret.json');
  expect(one.storage.log.filter((call) => call.path.includes('secret'))).toEqual([]);
});

it('two lost schemas whose files have one name in two folders get different names', async () => {
  const world = await memoryWorld([
    SCHEMA_X,
    { id: 'sch_q', name: 'q', file: 'schemas/sub/x.json' },
    SCHEMA_Z,
  ]);
  const one = await world.open();

  await world.edit((all) =>
    all.map((entry) => (entry.id === SCHEMA_Z.id ? entry : { ...entry, id: `${entry.id}_new` })),
  );
  ok(await one.save(SCHEMA_Z.id, 'z'));
  const files = listOf(one).map(([, file]) => file);

  expect(files).toHaveLength(5);
  expect(new Set(files).size).toBe(5);
});

it('two lost entries never come back with one file: the path of A was corrected onto the file of B', async () => {
  const world = await memoryWorld([SCHEMA_A, SCHEMA_B, SCHEMA_Z]);
  const one = await world.open();

  // another window: B is out of project.json, A lies at the path of B, the file there is cut
  await world.edit((all) =>
    all
      .filter((entry) => entry.id !== SCHEMA_B.id)
      .map((entry) => (entry.id === SCHEMA_A.id ? { ...entry, file: SCHEMA_B.file } : entry)),
  );
  await world.put(SCHEMA_B.file, '{');
  one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, () =>
    world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_A.id)),
  );
  await one.contracts(SCHEMA_A.id, '/edit');
  const files = (await world.entries()).map((entry) => entry.file);

  expect(new Set(files).size).toBe(files.length);
  expect(files).toContain(SCHEMA_B.file);
});

it('a new schema takes no name an entry has in a folder of schemas/ either, as before', async () => {
  const world = await memoryWorld([
    { id: 'sch_q', name: 'q', file: 'schemas/sub/x.json' },
    SCHEMA_Z,
  ]);
  const one = await world.open();

  ok(await one.create('x'));
  expect((await world.entries()).map((entry) => entry.file)).toContain('schemas/x-2.json');
});
