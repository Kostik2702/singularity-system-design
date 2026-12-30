// @vitest-environment node
// SSD-798, stage A (tester): F5 of SSD-789 on a real disk, as SSD-855 has it. The project lies in a folder of the file
// system; the other program works through `fs`, and what is left is read through `fs` too.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadContracts, openProject } from '@/storage/projects';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';
import { Tap, SCHEMA_X, SCHEMA_Z, contractsOf, makeWorld, ok, toJsonText } from './support';
import type { World } from './support';

const roots: string[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await fs.rm(root, { recursive: true, force: true });
  }
});
const CONTRACTS_PATH_X = 'schemas/x.contracts.json';
const BACKUP = 'schemas/x.contracts.20260101T000000Z.bak.json';

async function createWorld(): Promise<{ world: World; at: (relativePath: string) => string }> {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ssd-798-')));

  roots.push(root);
  const world = await makeWorld(new NodeFsAdapter(), root, [SCHEMA_X, SCHEMA_Z]);

  return { world, at: (relativePath) => path.join(world.dir, relativePath) };
}

async function dropEntry(file: string) {
  const raw = JSON.parse(await fs.readFile(file, 'utf8')) as { schemas: { id: string }[] };

  raw.schemas = raw.schemas.filter((schema) => schema.id !== SCHEMA_X.id);
  await fs.writeFile(file, JSON.stringify(raw));
}

async function listed(dir: string) {
  return (await fs.readdir(dir)).sort();
}

describe('F5 on a real disk', () => {
  it.each<[string, (at: (relativePath: string) => string) => Promise<void>, string[]]>([
    ['the contracts are erased', (at) => fs.unlink(at(CONTRACTS_PATH_X)), []],
    [
      'the contracts are renamed to a copy',
      (at) => fs.rename(at(CONTRACTS_PATH_X), at(BACKUP)),
      [BACKUP],
    ],
    [
      'the contracts of a schema that is not in the project are put there',
      (at) => fs.writeFile(at(CONTRACTS_PATH_X), toJsonText(contractsOf('sch_gone'))),
      [],
    ],
  ])('%s with the entry, right after they were written', async (label, act, more) => {
    const { world, at } = await createWorld();
    const one = await world.open();
    const sheet = await fs.readFile(at(SCHEMA_X.file));
    let copy: Buffer | null = null;

    one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, async () => {
      await dropEntry(at('project.json'));
      await act(at);

      if (more.length > 0) {
        copy = await fs.readFile(at(BACKUP));
      }
    });
    const written = ok(await one.contracts(SCHEMA_X.id, '/edit'));

    const raw = JSON.parse(await fs.readFile(at('project.json'), 'utf8')) as {
      schemas: { id: string; file: string }[];
    };

    expect(raw.schemas.find((schema) => schema.id === SCHEMA_X.id)?.file).toBe(SCHEMA_X.file);
    expect(JSON.parse(await fs.readFile(at(CONTRACTS_PATH_X), 'utf8'))).toMatchObject({
      schemaId: SCHEMA_X.id,
      edges: { e_1: [{ path: '/edit' }] },
    });
    expect((await fs.readFile(at(SCHEMA_X.file))).equals(sheet)).toBe(true);

    if (copy !== null) {
      expect((await fs.readFile(at(BACKUP))).equals(copy)).toBe(true);
    }

    const names = await listed(at('schemas'));
    const copies = names.filter((name) => name.endsWith('.bak.json'));

    if (label.includes('not in the project')) {
      expect(copies.map((name) => at(`schemas/${name}`))).toEqual([written.aside]);
      expect(await fs.readFile(written.aside!, 'utf8')).toBe(toJsonText(contractsOf('sch_gone')));
    } else {
      expect(copies.map((name) => `schemas/${name}`)).toEqual(more);
    }

    expect(names.filter((name) => name.endsWith('.tmp') || name.startsWith('.'))).toEqual([]);

    // a new start of the application: the project opens and shows the edit, and the copy is still there
    const anew = new Tap(new NodeFsAdapter());
    const project = ok(await openProject(anew, world.dir));

    expect(ok(await loadContracts({ adapter: anew, project }, SCHEMA_X.id))).toMatchObject({
      kind: 'ours',
      doc: { edges: { e_1: [{ path: '/edit' }] } },
    });
    expect(await listed(at('schemas'))).toEqual(names);
  });

  it('erased in the repeat too: refused, and the entry is not there', async () => {
    const { world, at } = await createWorld();
    const one = await world.open();

    for (const nth of [2, 4]) {
      one.storage.before({ op: 'readText', ends: 'project.json', nth }, async () => {
        await dropEntry(at('project.json'));
        await fs.unlink(at(CONTRACTS_PATH_X));
      });
    }

    expect(await one.contracts(SCHEMA_X.id, '/edit')).toMatchObject({
      ok: false,
      isWritten: false,
      error: { code: 'io', path: at('project.json') },
    });
    expect(await fs.readFile(at('project.json'), 'utf8')).not.toContain(SCHEMA_X.id);
    expect(await listed(at('schemas'))).toEqual(['x.json', 'z.contracts.json', 'z.json']);
    ok(await one.contracts(SCHEMA_X.id, '/edit', { kind: 'unsure' }));
    expect(await fs.readFile(at(CONTRACTS_PATH_X), 'utf8')).toContain('/edit');
  });
});
