// @vitest-environment node
// SSD-829 with FR-19 and FR-21 (tester): the first pass of an operation has written, project.json names another file for X
// by the second read, and the repeat is refused by what that file holds. What lies at the new path is whole, project.json
// is as the other program left it, a rename puts its first file back. What the first pass of a save wrote stays, and
// the save says so with `isSchemaWritten` (SSD-828, AC-22).
import { expect, it } from 'vitest';
import { X, Z, contractsOf, markOf, memoryWorld, part, schemaOf, text } from './support';
import type { Window, World } from './support';

const XC = 'schemas/x.contracts.json';
const MOVED = 'schemas/moved.json';
const MC = 'schemas/moved.contracts.json';
const OPS: [string, string, (one: Window) => Promise<unknown>][] = [
  ['save', X.file, (one) => one.save(X.id, 'edit')],
  ['rename', X.file, (one) => one.rename(X.id, 'New')],
  ['contracts', XC, (one) => one.contracts(X.id, '/edit')],
  ['start over', XC, (one) => one.startOver(X.id, XC)],
];
const THERE: [string, string, (w: World, one: Window) => Promise<unknown>][] = [
  ['Z', 'schema_mismatch', (w) => w.put(MOVED, text(schemaOf(Z.id, 'z', 'work of Z')))],
  [
    'a schema not in the project',
    'schema_mismatch',
    (w) => w.put(MOVED, text(schemaOf('sch_third', 'third', 'work'))),
  ],
  [
    'X of a newer format',
    'newer_version',
    (w) => w.put(MOVED, text({ ...schemaOf(X.id, 'x', 'theirs'), formatVersion: 2 })),
  ],
  [
    'what cannot be read',
    'io',
    async (w, one) => {
      await w.put(MOVED, text(schemaOf(X.id, 'x', 'theirs')));
      one.st.break('readBytes', MOVED);
    },
  ],
];
const WHEN = ['before the write', 'after the write'] as const;

it.each(
  OPS.flatMap((op) =>
    THERE.flatMap((there) => WHEN.map((when) => [op[0], there[0], when, op, there] as const)),
  ),
)('%s, the new path holds %s, changed %s', async (name, _l, when, [, file, act], [, code, put]) => {
  const w = await memoryWorld([X, Z]);
  const one = await w.open();
  const first = await w.snap();
  let left: Record<string, string> = {};
  const change = async () => {
    await put(w, one);
    await w.put(MC, text(contractsOf(Z.id, '/theirs')));
    await w.edit((all) => all.map((e) => (e.id === X.id ? { ...e, file: MOVED } : e)));
    left = await w.snap();
  };

  if (when === 'before the write') {
    one.st.before('writeText', file, 1, change);
  } else {
    one.st.before('readText', 'project.json', 2, change);
  }

  const r = (await act(one)) as { error: object; isWritten?: boolean };

  expect(r).toMatchObject({ ok: false, error: { code, path: w.path(MOVED) } });

  if (name === 'save') {
    expect(r.error).toHaveProperty('isSchemaWritten', true);
  } else {
    expect(r.error).not.toHaveProperty('isSchemaWritten');
  }

  const after = await w.snap();
  const rest = [MOVED, MC, 'project.json', Z.file, 'schemas/z.contracts.json'];

  expect(part(after, rest)).toEqual(part(left, rest));
  // the window keeps its own path: nothing was accepted
  expect(one.fileOf(X.id)).toBe(X.file);

  if (name === 'rename') {
    expect(after[X.file]).toBe(first[X.file]);
  }

  if (name === 'save') {
    expect(markOf(JSON.parse(after[X.file]!))).toBe('edit');
  }

  if (r.isWritten !== undefined) {
    expect(r.isWritten).toBe(false);
    expect(after[X.file]).toBe(first[X.file]);
  }

  if (name === 'start over') {
    expect(
      Object.entries(after)
        .filter(([n]) => n.endsWith('.bak.json'))
        .map(([, c]) => c),
    ).toEqual([first[XC]]);
  }

  // project.json was read once in each pass before its write, and once more by the first
  expect(one.st.log.filter((c) => c.path.endsWith('project.json')).map((c) => c.op)).toEqual(
    Array(3).fill('readText'),
  );
  // the disk is put right: the operation goes through where the entry points
  one.st.mend();
  await w.put(MOVED, text(schemaOf(X.id, 'x')));
  await w.put(MC, text(contractsOf(X.id)));
  expect(await act(name === 'start over' ? await w.open() : one)).toMatchObject(
    name === 'start over'
      ? { ok: false, error: { code: 'contracts_path_conflict' } }
      : { ok: true },
  );
});
