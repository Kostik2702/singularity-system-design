// The folder of an open project is taken aside whole and another put in its place. The other program never uses the
// storage of the window; files and folders, empty ones too, are compared byte for byte.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';
import {
  Tap,
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  makeWorld,
  ok,
  schemaOf,
  toJsonText,
} from '@tests/storage/stale-project/support';
import type { Seed, Window, World } from '@tests/storage/stale-project/support';
import { loadSchema, openProject } from '@/storage/projects';
import type { FileTexts } from '@/storage/testing/file-texts';
import { latin } from '@tests/storage/other-branch/support';

export const KINDS = ['memory', 'disk'] as const;
export type Kind = (typeof KINDS)[number];

export const MANIFEST = 'project.json';
export const CONTRACTS_PATH_X = 'schemas/x.contracts.json';
export const SCHEMA_Y: Seed = { id: 'sch_y', name: 'Of the other', file: 'schemas/x.json' };
export const SCHEMA_V: Seed = { id: 'sch_v', name: 'Second of the other', file: 'schemas/z.json' };
export const NEW_ID = 'prj_2';

const cleanups: (() => Promise<void>)[] = [];

export async function cleanup(): Promise<void> {
  for (const run of cleanups.splice(0)) {
    await run();
  }
}

export async function rootOf(kind: Kind): Promise<{ inner: StorageAdapter; root: string }> {
  if (kind === 'memory') {
    const inner = new MemoryStorage();

    await inner.mkdir('/work');

    return { inner, root: '/work' };
  }

  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ssd-799-')));

  cleanups.push(() => fs.rm(root, { recursive: true, force: true }));

  return { inner: new NodeFsAdapter(), root };
}

/** Path to bytes as latin-1 text; a folder is its path with "/" at the end and an empty text. */
export async function treeOf(inner: StorageAdapter, dir: string): Promise<FileTexts> {
  const out: FileTexts = {};
  const walk = async (at: string, prefix: string): Promise<void> => {
    for (const entry of await inner.list(at)) {
      const full = inner.join(at, entry.name);

      if (entry.kind === 'dir') {
        out[`${prefix}${entry.name}/`] = '';
        await walk(full, `${prefix}${entry.name}/`);
      } else {
        out[prefix + entry.name] = Buffer.from(await inner.readBytes(full)).toString('latin1');
      }
    }
  };

  await walk(dir, '');

  return out;
}

export async function lay(inner: StorageAdapter, dir: string, tree: FileTexts): Promise<void> {
  await inner.mkdir(dir);

  for (const [relativePath, bytes] of Object.entries(tree)) {
    if (relativePath.endsWith('/')) {
      await inner.mkdir(inner.join(dir, ...relativePath.slice(0, -1).split('/')));
    } else {
      const parts = relativePath.split('/');

      await inner.mkdir(inner.join(dir, ...parts.slice(0, -1)));
      await inner.writeBytes(inner.join(dir, ...parts), Buffer.from(bytes, 'latin1'));
    }
  }
}

/** The folder gets another name: a real rename on the disk, a copy of the same bytes in memory. */
export async function moveDir(inner: StorageAdapter, from: string, to: string): Promise<void> {
  if (inner instanceof NodeFsAdapter) {
    return fs.rename(from, to);
  }

  const tree = await treeOf(inner, from);

  await inner.remove(from);
  await lay(inner, to, tree);
}

/** `project.json` of the other project, by hand. */
export function theirs(seeds: readonly Seed[], more: object = {}): string {
  return toJsonText({
    formatVersion: 1,
    id: NEW_ID,
    name: 'Proj',
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-02T00:00:00.000Z',
    schemas: seeds.map(({ id, file, name }) => ({ id, file, name })),
    ...more,
  });
}

/** The whole folder of the other project: its schemas, their contracts and a folder with nothing in it. */
export function theirTree(seeds: readonly Seed[] = [SCHEMA_Y], more: object = {}): FileTexts {
  const tree: FileTexts = { 'drafts/': '', 'schemas/': '', [MANIFEST]: latin(theirs(seeds, more)) };

  for (const seed of seeds) {
    tree[seed.file] = latin(toJsonText(schemaOf(seed.id, seed.name, 'theirs')));
    tree[seed.file.replace('.json', '.contracts.json')] = latin(
      toJsonText(contractsOf(seed.id, '/theirs')),
    );
  }

  return tree;
}

export interface Scene {
  world: World;
  one: Window;
  inner: StorageAdapter;
  root: string;
  dir: string;
  /** Where the folder of the window lies while the other one is in its place. */
  aside: string;
  /** What was put in its place. */
  theirs: FileTexts;
  /** The folder of the window goes aside, the other one takes its place. */
  swap(): Promise<void>;
  /** The other folder is renamed to `proj-new`, that of the window comes back. */
  back(): Promise<void>;
  now(): Promise<FileTexts>;
  /** The other project is as it was put: every byte, every folder; and it opens with its own things. */
  intact(): Promise<void>;
}

export async function createScene(
  kind: Kind = 'memory',
  options: { tree?: FileTexts; seeds?: Seed[]; id?: string } = {},
): Promise<Scene> {
  const { inner, root } = await rootOf(kind);
  const world = await makeWorld(inner, root, options.seeds ?? [SCHEMA_X, SCHEMA_Z]);

  if (options.id !== undefined) {
    await world.put(MANIFEST, toJsonText({ ...(await world.raw()), id: options.id }));
  }

  const tree = options.tree ?? theirTree();
  const aside = inner.join(root, 'proj-old');
  const scene: Scene = {
    world,
    one: await world.open(),
    inner,
    root,
    dir: world.dir,
    aside,
    theirs: tree,
    async swap() {
      await moveDir(inner, world.dir, aside);
      await lay(inner, world.dir, tree);
    },
    async back() {
      await moveDir(inner, world.dir, inner.join(root, 'proj-new'));
      await moveDir(inner, aside, world.dir);
    },
    now: () => treeOf(inner, world.dir),
    async intact() {
      expect(await treeOf(inner, world.dir)).toEqual(tree);
      const raw = JSON.parse(Buffer.from(tree[MANIFEST]!, 'latin1').toString()) as {
        id: string;
        name: string;
        schemas: { id: string }[];
      };
      const tap = new Tap(inner);
      const project = ok(await openProject(tap, world.dir));

      expect(project.manifest).toMatchObject(raw);

      for (const { id } of raw.schemas) {
        const file = raw.schemas.find((schema) => schema.id === id) as unknown as { file: string };
        const content = JSON.parse(Buffer.from(tree[file.file]!, 'latin1').toString()) as object;

        if ('formatVersion' in content) {
          expect(ok(await loadSchema(tap, project, id)).id).toBe(id);
        }
      }

      expect(await treeOf(inner, world.dir)).toEqual(tree);
    },
  };

  return scene;
}

interface Answer {
  ok: boolean;
  error?: { code: string; path?: string };
  isWritten?: boolean;
}

export type Act = (one: Window) => Promise<Answer>;
/** The ten actions on an open window. */
export const ACTS: Record<string, Act> = {
  'saves X': (one) => one.save(SCHEMA_X.id, 'edit'),
  'saves Z': (one) => one.save(SCHEMA_Z.id, 'edit'),
  'creates W': (one) => one.create('w'),
  'renames X': (one) => one.rename(SCHEMA_X.id, 'New'),
  'renames Z': (one) => one.rename(SCHEMA_Z.id, 'New'),
  'deletes X': (one) => one.drop(SCHEMA_X.id),
  'deletes Z': (one) => one.drop(SCHEMA_Z.id),
  'writes the contracts of X': (one) => one.contracts(SCHEMA_X.id, '/edit'),
  'writes the contracts of Z': (one) => one.contracts(SCHEMA_Z.id, '/edit'),
  'starts the contracts of X over': (one) => one.startOver(SCHEMA_X.id),
};

export function ofContracts(label: string) {
  return label.includes('contracts');
}

/** The whole answer of the refusal: nothing else is said, no copy, nothing written. */
export function refusal(scene: Scene, label = ''): object {
  const error = { code: 'project_mismatch', path: scene.world.path(MANIFEST) };

  if (ofContracts(label)) {
    return { ok: false, error, isWritten: false, aside: null };
  }

  return { ok: false, error };
}

export function callsOf(scene: Scene) {
  return scene.one.storage.log.map((call) => `${call.op} ${call.path.slice(scene.dir.length + 1)}`);
}
