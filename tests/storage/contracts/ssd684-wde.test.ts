// SSD-684: mergeDiskEntries — own entries win, removedId is not brought back, disk order kept, same reference when nothing added.
import { expect, it } from 'vitest';
import { mergeDiskEntries } from '../../../src/storage/projects/manifest';

const e = (id: string, file: string, name = id) => ({
  id,
  file,
  name,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});
const m = (schemas: ReturnType<typeof e>[]) => ({
  formatVersion: 1,
  id: 'prj_1',
  name: 'P',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  schemas,
});
const A = e('sch_a', 'schemas/a.json');

it('W1 own entry wins over the disk entry with the same id', () => {
  const disk = m([e('sch_a', 'schemas/other.json', 'X')]);
  const mem = m([A]);
  const r = mergeDiskEntries(mem as never, disk as never);
  expect(r.schemas).toEqual([A]);
  expect(r).toBe(mem);
});
it('W2 removedId is not brought back; other added entries are, in disk order', () => {
  const disk = m([
    e('sch_z', 'schemas/z.json'),
    A,
    e('sch_b', 'schemas/b.json'),
    e('sch_c', 'schemas/c.json'),
  ]);
  const mem = m([A]);
  const r = mergeDiskEntries(mem as never, disk as never, 'sch_b');
  expect(r.schemas.map((s) => s.id)).toEqual(['sch_a', 'sch_z', 'sch_c']);
  expect(mem.schemas).toEqual([A]); // input not mutated
});
it('W3 nothing added -> same reference; no disk file -> same reference', () => {
  const mem = m([A]);
  expect(mergeDiskEntries(mem as never, m([A]) as never)).toBe(mem);
  expect(mergeDiskEntries(mem as never, null)).toBe(mem);
});
