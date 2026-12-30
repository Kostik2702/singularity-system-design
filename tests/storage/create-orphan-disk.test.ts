// SSD-406 (проверка SSD-368) на настоящем диске (NodeFsAdapter во временной папке): сбой записи project.json
// не оставляет папку; повтор получает то же имя; существовавшая папка с чужим содержимым цела.
// Ожидания — по критериям SSD-368, наблюдение — через fs, не через адаптер.
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createProject, listProjects } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createDiskBackend, type Backend } from './support';

function at(iso: string): { now: () => Date } {
  return { now: () => new Date(iso) };
}

const T0 = '2026-01-01T00:00:00.000Z';
let backend: Backend | undefined;

afterEach(async () => {
  await backend?.cleanup();
  backend = undefined;
});

describe('SSD-406 disk', () => {
  it('D1 write failure leaves nothing on disk; retry gets the same folder; listProjects lists it once', async () => {
    backend = await createDiskBackend();
    const storage = new ScriptedStorage(backend.adapter);
    const root = path.join(backend.root, 'projects');

    storage.failOn('writeText', { match: (filePath) => filePath.endsWith('/project.json') });
    expect((await createProject(storage, { root, name: 'Chat App' }, at(T0))).ok).toBe(false);
    expect(await fs.readdir(root)).toEqual([]);
    const retry = unwrap(await createProject(storage, { root, name: 'Chat App' }, at(T0)));

    expect(retry.dir).toBe(path.join(root, 'chat-app'));
    expect((await fs.readdir(retry.dir)).sort()).toEqual(['project.json', 'schemas']);
    expect(unwrap(await listProjects(storage, root)).map((project) => project.dir)).toEqual([
      retry.dir,
    ]);
  });

  it('D2 a folder made on disk by another process before our check, with a file, survives', async () => {
    backend = await createDiskBackend();
    const storage = new ScriptedStorage(backend.adapter);
    const root = path.join(backend.root, 'projects');
    const dir = path.join(root, 'chat-app');
    const parked = storage.hold('exists', dir);

    storage.failOn('writeText', {
      match: (filePath) => filePath.endsWith('/project.json'),
      times: Infinity,
    });
    const creating = createProject(storage, { root, name: 'Chat App' }, at(T0));

    await parked.reached;
    await fs.mkdir(path.join(dir, 'schemas'), { recursive: true });
    await fs.writeFile(path.join(dir, 'notes.txt'), 'theirs');
    parked.release();
    expect((await creating).ok).toBe(false);
    expect(await fs.readFile(path.join(dir, 'notes.txt'), 'utf8')).toBe('theirs');
  });
});
