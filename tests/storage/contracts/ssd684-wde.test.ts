// SSD-684: withDiskEntries — own entries win, removedId is not brought back, disk order kept, same reference when nothing added.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { withDiskEntries } from '../../../src/storage/projects/manifest';
import { NodeFsAdapter } from '../node-fs-adapter';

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
const dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await fs.rm(d, { recursive: true, force: true });
});
async function on(disk: string | null) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ssd684wde-'));
  dirs.push(dir);
  if (disk !== null) await fs.writeFile(path.join(dir, 'project.json'), disk);
  return dir;
}
const a = new NodeFsAdapter();
const A = e('sch_a', 'schemas/a.json');

it('W1 own entry wins over the disk entry with the same id', async () => {
  const dir = await on(JSON.stringify(m([e('sch_a', 'schemas/other.json', 'X')])));
  const mem = m([A]);
  const r = await withDiskEntries(a, dir, mem as never);
  expect(r.schemas).toEqual([A]);
  expect(r).toBe(mem);
});
it('W2 removedId is not brought back; other added entries are, in disk order', async () => {
  const dir = await on(
    JSON.stringify(
      m([
        e('sch_z', 'schemas/z.json'),
        A,
        e('sch_b', 'schemas/b.json'),
        e('sch_c', 'schemas/c.json'),
      ]),
    ),
  );
  const mem = m([A]);
  const r = await withDiskEntries(a, dir, mem as never, 'sch_b');
  expect(r.schemas.map((s) => s.id)).toEqual(['sch_a', 'sch_z', 'sch_c']);
  expect(mem.schemas).toEqual([A]); // input not mutated
});
it('W3 nothing added -> same reference; missing file -> same reference', async () => {
  const mem = m([A]);
  expect(await withDiskEntries(a, await on(JSON.stringify(m([A]))), mem as never)).toBe(mem);
  expect(await withDiskEntries(a, await on(null), mem as never)).toBe(mem);
  expect(await withDiskEntries(a, await on('{bad'), mem as never)).toBe(mem);
});
