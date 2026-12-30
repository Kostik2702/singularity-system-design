// @vitest-environment node
// SSD-805 (tester), S-1 and S-9 on the REAL disk: tests/storage/node-fs-adapter.ts below, the temporary files named and
// put in place (rename) as the desktop command does it. That adapter names its own ones `.<hex>.tmp`, which the cleanup
// does not take for ours, so the writes go through `TempDisk`.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openProject } from '@/storage/projects';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';
import {
  TempDisk,
  arrive,
  folder,
  ok,
  openScreen,
  putProject,
  readBack,
  wait,
  watch,
} from './support';

const roots: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();

  for (const root of roots.splice(0)) {
    await fs.rm(root, { recursive: true, force: true });
  }
});

async function realDisk(name = 'Мой проект (1)') {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ssd805-'));

  roots.push(root);
  const inner = new NodeFsAdapter();
  const disk = new TempDisk(inner, (temp, target) => fs.rename(temp, target));
  const dir = path.join(root, name);

  await putProject(inner, dir);

  return { disk, inner, dir, files: folder(inner, dir) };
}

describe('the real disk', () => {
  it('S-9 what interrupted writes left goes at the first open, foreign files stay', async () => {
    const { disk, dir, files } = await realDisk();
    const at = (...parts: string[]) => path.join(dir, ...parts);
    const left = [
      at('.project.json.18f3-0.tmp'.replace('-', 'z')),
      at('schemas', '.x.json.k1b.tmp'),
      at('schemas', '.x.contracts.json.9zz.tmp'),
      at('schemas', '.схема 1.json.0a.tmp'),
    ];
    const foreign = [
      at('notes.tmp'),
      at('.gitignore'),
      at('.hidden.tmp'),
      at('.a.json.K1B.tmp'),
      at('schemas', '.0a1b2c.tmp'),
      at('schemas', 'x.json.k1.tmp'),
      at('schemas', 'nested', '.deep.json.k3.tmp'),
    ];

    await fs.mkdir(at('schemas', 'nested'));
    await fs.mkdir(at('.dir.json.k4.tmp'));

    for (const file of [...left, ...foreign]) {
      await fs.writeFile(file, 'left');
    }

    const before = await files.all();

    ok(await openProject(disk, dir));
    const after = await files.all();
    const relative = (file: string) => path.relative(dir, file);

    expect(
      Object.keys(before)
        .filter((key) => !(key in after))
        .sort(),
    ).toEqual(left.map(relative).sort());

    for (const name of Object.keys(after)) {
      expect(after[name]).toBe(before[name]);
    }

    for (const file of foreign) {
      expect(Object.keys(after)).toContain(relative(file));
    }

    expect((await fs.stat(at('.dir.json.k4.tmp'))).isDirectory()).toBe(true);
  });

  it('S-1 the open waits for the contracts, their temporary file and an old leftover side by side', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { disk, dir, files } = await realDisk();
    const screen = await openScreen({ autosave: true, disk, dir });

    screen.addNode('N');
    screen.addContract('C');
    await fs.writeFile(path.join(dir, 'schemas', '.x.contracts.json.k1a.tmp'), 'left');
    const schema = disk.hold('writeText', '/x.json', 'temp');
    const contracts = disk.hold('writeText', '/x.contracts.json', 'temp');
    const open = screen.closeAndOpen();

    await arrive(schema, 'x.json');
    schema.release();
    await arrive(contracts, 'x.contracts.json');
    await wait(100);
    expect({ opened: open.settled(), stolen: disk.stolen }).toEqual({ opened: false, stolen: [] });
    contracts.release();
    const project = ok(await open.end());

    expect(await readBack(disk, project)).toEqual({
      nodes: ['Of s_x', 'Billing', 'N'],
      from: 'n_1',
      contracts: ['c_1', 'C'],
    });
    expect(await files.temps()).toEqual([]);
    expect(error).not.toHaveBeenCalled();
  });

  it('two opens in a row and a save between them: no write fails', async () => {
    const { disk, dir, files } = await realDisk();
    const screen = await openScreen({ autosave: true, disk, dir });

    for (let i = 0; i < 15; i += 1) {
      screen.addNode(`N${i}`);
      screen.addContract(`C${i}`);
      const opens = [watch(openProject(disk, dir), 'one'), watch(openProject(disk, dir), 'two')];

      await screen.open().persistence.save();
      expect(screen.open().persistence.lastError).toBeNull();

      for (const open of opens) {
        ok(await open.end());
      }
    }

    expect(disk.stolen).toEqual([]);
    expect(await files.nodes()).toContain('N14');
    expect(await files.contracts()).toContain('C14');
    expect(await files.temps()).toEqual([]);
  });
});
