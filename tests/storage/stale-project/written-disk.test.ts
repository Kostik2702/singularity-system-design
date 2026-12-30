// @vitest-environment node
// SSD-864, S-4 (tester), on a real disk: project.json names the file of X in another case or another Unicode form, the
// files keep their names. Whether that name opens the file is asked of the disk itself, past the application.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { contractsFileOf } from '@/storage/projects';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';
import { SCHEMA_X, SCHEMA_Z, contractsOf, makeWorld, toJsonText } from './support';

const roots: string[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await fs.rm(root, { recursive: true, force: true });
  }
});

it.each([
  ['case', 'schemas/x.json', 'schemas/X.json'],
  ['NFC to NFD', 'schemas/\u0439.json', 'schemas/\u0438\u0306.json'],
])('the name differs in %s only: the disk answers', async (_what, file, named) => {
  expect(named).not.toBe(file);
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ssd-864-')));

  roots.push(root);
  const world = await makeWorld(new NodeFsAdapter(), root, [{ ...SCHEMA_X, file }, SCHEMA_Z]);
  const one = await world.open();

  one.storage.break('writeText', contractsFileOf(named));
  one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, () =>
    world.edit((all) =>
      all.map((entry) => (entry.id === SCHEMA_X.id ? { ...entry, file: named } : entry)),
    ),
  );
  const result = await one.contracts(SCHEMA_X.id, '/edit');
  const opens = await fs.readFile(path.join(world.dir, contractsFileOf(named)), 'utf8').then(
    (there) => there === toJsonText(contractsOf(SCHEMA_X.id, '/edit')),
    () => false,
  );

  // macOS takes both forms for one name; a disk that does not is told apart in `written.test.ts` too
  if (process.platform === 'darwin') {
    expect(opens).toBe(true);
  }

  expect(await fs.readFile(path.join(world.dir, contractsFileOf(file)), 'utf8')).toBe(
    toJsonText(contractsOf(SCHEMA_X.id, '/edit')),
  );
  expect(result).toMatchObject({ ok: false, isWritten: opens, isRepeated: true });
});
