// @vitest-environment node
// SSD-864, S-4 (tester), on a real disk: project.json names the file of X in another case or another Unicode form, the
// files keep their names. Whether that name opens the file is asked of the disk itself, past the application.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { contractsFileOf } from '@/storage/projects';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';
import { X, Z, contractsOf, makeWorld, text } from './support';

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
  const w = await makeWorld(new NodeFsAdapter(), root, [{ ...X, file }, Z]);
  const one = await w.open();

  one.st.break('writeText', contractsFileOf(named));
  one.st.before('readText', 'project.json', 2, () =>
    w.edit((all) => all.map((e) => (e.id === X.id ? { ...e, file: named } : e))),
  );
  const r = await one.contracts(X.id, '/edit');
  const opens = await fs.readFile(path.join(w.dir, contractsFileOf(named)), 'utf8').then(
    (there) => there === text(contractsOf(X.id, '/edit')),
    () => false,
  );

  // macOS takes both forms for one name; a disk that does not is told apart in `written.test.ts` too
  if (process.platform === 'darwin') {
    expect(opens).toBe(true);
  }

  expect(await fs.readFile(path.join(w.dir, contractsFileOf(file)), 'utf8')).toBe(
    text(contractsOf(X.id, '/edit')),
  );
  expect(r).toMatchObject({ ok: false, isWritten: opens, isRepeated: true });
});
