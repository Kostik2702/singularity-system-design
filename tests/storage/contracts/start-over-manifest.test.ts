// SSD-724 (moved from the SSD-723 check): SSD-715 at the session level, on the real file system: «Start over» while
// project.json is unreadable rejects with ProjectOpError(manifest_unreadable, reason, path of project.json), writes no
// byte, the session is not stuck (a later start after the file is fixed goes through). Oracles: SSD-710/715 criteria,
// the bytes read past the product with node:fs.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { Project } from '@/common/types/storage/project';
import { blankSchema } from '@/model/fixtures';
import { contractsFileOf, createProject, createSchema, saveSchema } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { ProjectOpError } from '@/features/app-context';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';
import { settleAll } from '@tests/editor/session-contracts/support';

function now() {
  return new Date(2020, 0, 2, 12);
}

const temps: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();

  for (const dir of temps.splice(0)) {
    for (const entry of await fs.readdir(dir)) {
      await fs.chmod(nodePath.join(dir, entry, 'project.json'), 0o644).catch(() => undefined);
    }

    await fs.rm(dir, { recursive: true, force: true });
  }
});

async function snapshot(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const walk = async (folder: string) => {
    for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
      const file = nodePath.join(folder, entry.name);

      if (entry.isDirectory()) {
        await walk(file);
      } else {
        const stats = await fs.stat(file);

        out[file] =
          stats.mode & 0o400 ? await fs.readFile(file, 'utf8') : `<mode ${stats.mode & 0o777}>`;
      }
    }
  };

  await walk(dir);

  return out;
}

async function createWorld() {
  const root = await fs.mkdtemp(nodePath.join(os.tmpdir(), 'ssd723-'));

  temps.push(root);
  const storage = new NodeFsAdapter();
  let project: Project = unwrap(
    await createProject(storage, { root: `${root}/p`, name: 'Chat' }, { now }),
  );
  const first = unwrap(await createSchema({ adapter: storage, project }, 'Alpha', { now }));

  project = first.project;
  const schema: SchemaFile = blankSchema({
    id: first.schema.id,
    name: 'Alpha',
    nodes: [
      { id: 'a', type: 'client', name: 'A' },
      { id: 'b', type: 'service', name: 'B' },
    ],
    edges: [{ id: 'e1', type: 'http', from: { node: 'a' }, to: { node: 'b' } }],
    layout: { nodes: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 } }, edges: { e1: { waypoints: [] } } },
  });

  project = unwrap(await saveSchema({ adapter: storage, project }, schema, { now }));
  const contractsPath = storage.join(
    project.dir,
    contractsFileOf(project.manifest.schemas[0]!.file),
  );
  const manifest = storage.join(project.dir, 'project.json');

  await fs.writeFile(contractsPath, 'not json');
  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => false,
    onLeave: vi.fn(),
  });

  session.start();
  await settleAll();

  for (let i = 0; i < 400 && session.getSnapshot().session === null; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }

  const open = () => session.getSnapshot().session!;
  const phase = () => open().store.getState().contracts;

  return { root, project: project.dir, manifest, contractsPath, session, open, phase };
}

const breakers = {
  corrupt: (path: string) => fs.writeFile(path, '{oops'),
  newer_version: async (path: string) =>
    fs.writeFile(
      path,
      (await fs.readFile(path, 'utf8')).replace(/"formatVersion": \d+/, '"formatVersion": 99'),
    ),
  io: (path: string) => fs.chmod(path, 0o000),
} as const;

describe('SSD-723 session «Start over» with an unreadable project.json', () => {
  for (const reason of ['corrupt', 'newer_version', 'io'] as const) {
    it(`P715-S1 ${reason}: rejects ProjectOpError with reason and the project.json path; no byte; not stuck`, async () => {
      const world = await createWorld();

      await world.open().contracts.enter();
      await settleAll();
      expect(world.phase()).toMatchObject({ kind: 'blocked', block: { code: 'corrupt' } });
      const before = await fs.readFile(world.manifest, 'utf8');

      await breakers[reason](world.manifest);

      // fixture control
      if (reason === 'newer_version') {
        expect(await fs.readFile(world.manifest, 'utf8')).toContain('"formatVersion": 99');
      }

      const disk = await snapshot(world.project);

      const caught = await world
        .open()
        .contracts.startOver()
        .then(
          (value) => ({ resolved: value }),
          (error: unknown) => ({ rejected: error }),
        );

      expect('rejected' in caught).toBe(true);
      const rejection = (caught as { rejected: unknown }).rejected;

      expect(rejection).toBeInstanceOf(ProjectOpError);
      expect((rejection as ProjectOpError).projectError).toEqual({
        code: 'manifest_unreadable',
        reason,
        path: world.manifest,
      });
      expect(await snapshot(world.project)).toEqual(disk);

      // the file is fixed: the next start goes through (the "starting" guard was released)
      await fs.chmod(world.manifest, 0o644);
      await fs.writeFile(world.manifest, before);
      const again = await world.open().contracts.startOver();

      expect(again).not.toBeNull();
      expect(await fs.readFile(world.contractsPath, 'utf8')).not.toBe('not json');
      expect(world.phase().kind).toBe('ready');
    });
  }

  it('N715-S2 negative: project.json readable, the write of C refused (folder read-only) - null, as before', async () => {
    const world = await createWorld();

    await world.open().contracts.enter();
    await settleAll();
    expect(world.phase()).toMatchObject({ kind: 'blocked', block: { code: 'corrupt' } });
    const schemas = nodePath.dirname(world.contractsPath);

    await fs.chmod(schemas, 0o555);

    try {
      expect(await world.open().contracts.startOver()).toBeNull();
    } finally {
      await fs.chmod(schemas, 0o755);
    }

    expect(await fs.readFile(world.contractsPath, 'utf8')).toBe('not json');
  });
});
