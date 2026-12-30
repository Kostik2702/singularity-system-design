// SSD-684, SSD-789: mergeDiskEntries — the entries and their order are those of the disk; of the entry the operation works
// with only the named fields come from memory; removedId is not brought back; what the disk lost goes last.
import { expect, it } from 'vitest';
import { mergeDiskEntries } from '@/storage/projects/manifest';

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

/** The manifest passed in, checked to be as it was once the merge is done. */
const untouched = (mem: ReturnType<typeof m>) => {
  const copy = structuredClone(mem);

  return () => expect(mem).toEqual(copy);
};

it('W1 the entry of the disk wins over the one in memory with the same id', () => {
  const onDisk = { ...e('sch_a', 'schemas/other.json', 'X'), note: 'by hand' };
  const mem = m([A]);
  const same = untouched(mem);

  expect(mergeDiskEntries(mem as never, m([onDisk]) as never).schemas).toEqual([onDisk]);
  same();
});
it('W1 of the entry of the operation only the named fields come from memory', () => {
  const onDisk = { ...e('sch_a', 'schemas/other.json', 'X'), note: 'by hand' };
  const B = e('sch_b', 'schemas/b.json');
  const mem = m([
    { ...A, name: 'Mine' },
    { ...B, name: 'Mine too' },
  ]);
  const same = untouched(mem);
  const own = { id: 'sch_a', sets: ['name' as const] };
  const r = mergeDiskEntries(mem as never, m([onDisk, B]) as never, { own });

  expect(r.schemas).toEqual([{ ...onDisk, name: 'Mine' }, B]);
  same();
});
it('W2 removedId is not brought back; the order is that of the disk, what the disk lost goes last', () => {
  const lost = e('sch_l', 'schemas/l.json');
  const disk = m([
    e('sch_z', 'schemas/z.json'),
    A,
    e('sch_b', 'schemas/b.json'),
    e('sch_c', 'schemas/c.json'),
  ]);
  const mem = m([lost, A]);
  const same = untouched(mem);
  const r = mergeDiskEntries(mem as never, disk as never, { removedId: 'sch_b' });

  expect(r.schemas.map((s) => s.id)).toEqual(['sch_z', 'sch_a', 'sch_c', 'sch_l']);
  expect(mergeDiskEntries(mem as never, m([A]) as never, { removedId: 'sch_l' }).schemas).toEqual([
    A,
  ]);
  same();
});
it('W3 nothing added: the same content; no disk file: the manifest of memory', () => {
  const mem = m([A]);
  const same = untouched(mem);

  expect(mergeDiskEntries(mem as never, m([A]) as never)).toEqual(mem);
  expect(mergeDiskEntries(mem as never, null)).toEqual(mem);
  same();
});
