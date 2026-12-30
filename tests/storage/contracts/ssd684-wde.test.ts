// SSD-684, SSD-789: mergeDiskEntries — the entries and their order are those of the disk; of the entry the operation works
// with only the named fields come from memory; removedId is not brought back; what the disk lost goes last.
import { expect, it } from 'vitest';
import { mergeDiskEntries } from '@/storage/projects/manifest';

function expected(id: string, file: string, name = id) {
  return {
    id,
    file,
    name,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function message(schemas: ReturnType<typeof expected>[]) {
  return {
    formatVersion: 1,
    id: 'prj_1',
    name: 'P',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    schemas,
  };
}

const SHEET_PATH_A = expected('sch_a', 'schemas/a.json');

/** The manifest passed in, checked to be as it was once the merge is done. */
function untouched(mem: ReturnType<typeof message>) {
  const copy = structuredClone(mem);

  return () => expect(mem).toEqual(copy);
}

it('W1 the entry of the disk wins over the one in memory with the same id', () => {
  const onDisk = { ...expected('sch_a', 'schemas/other.json', 'X'), note: 'by hand' };
  const mem = message([SHEET_PATH_A]);
  const same = untouched(mem);

  expect(mergeDiskEntries(mem as never, message([onDisk]) as never).schemas).toEqual([onDisk]);
  same();
});
it('W1 of the entry of the operation only the named fields come from memory', () => {
  const onDisk = { ...expected('sch_a', 'schemas/other.json', 'X'), note: 'by hand' };
  const sheetPathB = expected('sch_b', 'schemas/b.json');
  const mem = message([
    { ...SHEET_PATH_A, name: 'Mine' },
    { ...sheetPathB, name: 'Mine too' },
  ]);
  const same = untouched(mem);
  const own = { id: 'sch_a', sets: ['name' as const] };
  const entries = mergeDiskEntries(mem as never, message([onDisk, sheetPathB]) as never, { own });

  expect(entries.schemas).toEqual([{ ...onDisk, name: 'Mine' }, sheetPathB]);
  same();
});
it('W2 removedId is not brought back; the order is that of the disk, what the disk lost goes last', () => {
  const lost = expected('sch_l', 'schemas/l.json');
  const disk = message([
    expected('sch_z', 'schemas/z.json'),
    SHEET_PATH_A,
    expected('sch_b', 'schemas/b.json'),
    expected('sch_c', 'schemas/c.json'),
  ]);
  const mem = message([lost, SHEET_PATH_A]);
  const same = untouched(mem);
  const entries = mergeDiskEntries(mem as never, disk as never, { removedId: 'sch_b' });

  expect(entries.schemas.map((entry) => entry.id)).toEqual(['sch_z', 'sch_a', 'sch_c', 'sch_l']);
  expect(
    mergeDiskEntries(mem as never, message([SHEET_PATH_A]) as never, { removedId: 'sch_l' })
      .schemas,
  ).toEqual([SHEET_PATH_A]);
  same();
});
it('W3 nothing added: the same content; no disk file: the manifest of memory', () => {
  const mem = message([SHEET_PATH_A]);
  const same = untouched(mem);

  expect(mergeDiskEntries(mem as never, message([SHEET_PATH_A]) as never)).toEqual(mem);
  expect(mergeDiskEntries(mem as never, null)).toEqual(mem);
  same();
});
