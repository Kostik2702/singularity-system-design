// @vitest-environment node
// SSD-798, stage A (tester): F5 of SSD-789 on a real disk, as SSD-855 has it. The project lies in a folder of the file
// system; the other program works through `fs`, and what is left is read through `fs` too.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadContracts, openProject } from '@/storage/projects';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';
import { Tap, X, Z, contractsOf, makeWorld, ok, text } from './support';
import type { World } from './support';

const roots: string[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await fs.rm(root, { recursive: true, force: true });
  }
});
const XC = 'schemas/x.contracts.json';
const BAK = 'schemas/x.contracts.20260101T000000Z.bak.json';

async function world(): Promise<{ w: World; at: (rel: string) => string }> {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ssd-798-')));

  roots.push(root);
  const w = await makeWorld(new NodeFsAdapter(), root, [X, Z]);

  return { w, at: (rel) => path.join(w.dir, rel) };
}

const dropEntry = async (file: string) => {
  const raw = JSON.parse(await fs.readFile(file, 'utf8')) as { schemas: { id: string }[] };

  raw.schemas = raw.schemas.filter((e) => e.id !== X.id);
  await fs.writeFile(file, JSON.stringify(raw));
};

const listed = async (dir: string) => (await fs.readdir(dir)).sort();

describe('F5 on a real disk', () => {
  it.each<[string, (at: (rel: string) => string) => Promise<void>, string[]]>([
    ['the contracts are erased', (at) => fs.unlink(at(XC)), []],
    ['the contracts are renamed to a copy', (at) => fs.rename(at(XC), at(BAK)), [BAK]],
    [
      'the contracts of a schema that is not in the project are put there',
      (at) => fs.writeFile(at(XC), text(contractsOf('sch_gone'))),
      [],
    ],
  ])('%s with the entry, right after they were written', async (label, act, more) => {
    const { w, at } = await world();
    const one = await w.open();
    const sheet = await fs.readFile(at(X.file));
    let copy: Buffer | null = null;

    one.st.before('readText', 'project.json', 2, async () => {
      await dropEntry(at('project.json'));
      await act(at);

      if (more.length > 0) {
        copy = await fs.readFile(at(BAK));
      }
    });
    const r = ok(await one.contracts(X.id, '/edit'));

    const raw = JSON.parse(await fs.readFile(at('project.json'), 'utf8')) as {
      schemas: { id: string; file: string }[];
    };

    expect(raw.schemas.find((e) => e.id === X.id)?.file).toBe(X.file);
    expect(JSON.parse(await fs.readFile(at(XC), 'utf8'))).toMatchObject({
      schemaId: X.id,
      edges: { e_1: [{ path: '/edit' }] },
    });
    expect((await fs.readFile(at(X.file))).equals(sheet)).toBe(true);

    if (copy !== null) {
      expect((await fs.readFile(at(BAK))).equals(copy)).toBe(true);
    }

    const names = await listed(at('schemas'));
    const copies = names.filter((n) => n.endsWith('.bak.json'));

    if (label.includes('not in the project')) {
      expect(copies.map((n) => at(`schemas/${n}`))).toEqual([r.aside]);
      expect(await fs.readFile(r.aside!, 'utf8')).toBe(text(contractsOf('sch_gone')));
    } else {
      expect(copies.map((n) => `schemas/${n}`)).toEqual(more);
    }

    expect(names.filter((n) => n.endsWith('.tmp') || n.startsWith('.'))).toEqual([]);

    // a new start of the application: the project opens and shows the edit, and the copy is still there
    const anew = new Tap(new NodeFsAdapter());
    const project = ok(await openProject(anew, w.dir));

    expect(ok(await loadContracts({ adapter: anew, project }, X.id))).toMatchObject({
      kind: 'ours',
      doc: { edges: { e_1: [{ path: '/edit' }] } },
    });
    expect(await listed(at('schemas'))).toEqual(names);
  });

  it('erased in the repeat too: refused, and the entry is not there', async () => {
    const { w, at } = await world();
    const one = await w.open();

    for (const nth of [2, 4]) {
      one.st.before('readText', 'project.json', nth, async () => {
        await dropEntry(at('project.json'));
        await fs.unlink(at(XC));
      });
    }

    expect(await one.contracts(X.id, '/edit')).toMatchObject({
      ok: false,
      isWritten: false,
      error: { code: 'io', path: at('project.json') },
    });
    expect(await fs.readFile(at('project.json'), 'utf8')).not.toContain(X.id);
    expect(await listed(at('schemas'))).toEqual(['x.json', 'z.contracts.json', 'z.json']);
    ok(await one.contracts(X.id, '/edit', { kind: 'unsure' }));
    expect(await fs.readFile(at(XC), 'utf8')).toContain('/edit');
  });
});
