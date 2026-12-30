// SSD-799 (tester): the folder of an open project is taken aside whole and another project is put in its place, in
// memory or on a real disk. The other program never works through the storage of the window; files AND folders, empty
// ones too, are compared byte for byte.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';
import {
  T0,
  Tap,
  X,
  Z,
  contractsOf,
  makeWorld,
  ok,
  schemaOf,
  text,
} from '@tests/storage/stale-project/support';
import type { Seed, Window, World } from '@tests/storage/stale-project/support';
import { loadSchema, openProject } from '@/storage/projects';

export const KINDS = ['memory', 'disk'] as const;
export type Kind = (typeof KINDS)[number];
/** `path` -> bytes as latin-1; a folder is `path/` -> ''. */
export type Tree = Record<string, string>;

export const MANIFEST = 'project.json';
export const XC = 'schemas/x.contracts.json';
export const Y: Seed = { id: 'sch_y', name: 'Of the other', file: 'schemas/x.json' };
export const V: Seed = { id: 'sch_v', name: 'Second of the other', file: 'schemas/z.json' };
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

export async function treeOf(inner: StorageAdapter, dir: string): Promise<Tree> {
  const out: Tree = {};
  const walk = async (at: string, prefix: string): Promise<void> => {
    for (const e of await inner.list(at)) {
      const full = inner.join(at, e.name);

      if (e.kind === 'dir') {
        out[`${prefix}${e.name}/`] = '';
        await walk(full, `${prefix}${e.name}/`);
      } else {
        out[prefix + e.name] = Buffer.from(await inner.readBytes(full)).toString('latin1');
      }
    }
  };

  await walk(dir, '');

  return out;
}

export async function lay(inner: StorageAdapter, dir: string, tree: Tree): Promise<void> {
  await inner.mkdir(dir);

  for (const [rel, bytes] of Object.entries(tree)) {
    if (rel.endsWith('/')) {
      await inner.mkdir(inner.join(dir, ...rel.slice(0, -1).split('/')));
    } else {
      const parts = rel.split('/');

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

/** project.json of the other project, by hand. */
export const theirs = (seeds: readonly Seed[], more: object = {}): string =>
  text({
    formatVersion: 1,
    id: NEW_ID,
    name: 'Proj',
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-02T00:00:00.000Z',
    schemas: seeds.map(({ id, file, name }) => ({ id, file, name })),
    ...more,
  });
const latin = (value: string) => Buffer.from(value).toString('latin1');

/** The whole folder of the other project: its schemas, their contracts and a folder with nothing in it. */
export function theirTree(seeds: readonly Seed[] = [Y], more: object = {}): Tree {
  const tree: Tree = { 'drafts/': '', 'schemas/': '', [MANIFEST]: latin(theirs(seeds, more)) };

  for (const seed of seeds) {
    tree[seed.file] = latin(text(schemaOf(seed.id, seed.name, 'theirs')));
    tree[seed.file.replace('.json', '.contracts.json')] = latin(
      text(contractsOf(seed.id, '/theirs')),
    );
  }

  return tree;
}

export interface Scene {
  w: World;
  one: Window;
  inner: StorageAdapter;
  root: string;
  dir: string;
  /** Where the folder of the window lies while the other one is in its place. */
  aside: string;
  /** What was put in its place. */
  theirs: Tree;
  /** The folder of the window goes aside, the other one takes its place. */
  swap(): Promise<void>;
  /** The other folder is renamed to `proj-new`, that of the window comes back. */
  back(): Promise<void>;
  now(): Promise<Tree>;
  /** The other project is as it was put: every byte, every folder; and it opens with its own things. */
  intact(): Promise<void>;
}

export async function scene(
  kind: Kind = 'memory',
  options: { tree?: Tree; seeds?: Seed[]; id?: string } = {},
): Promise<Scene> {
  const { inner, root } = await rootOf(kind);
  const w = await makeWorld(inner, root, options.seeds ?? [X, Z]);

  if (options.id !== undefined) {
    await w.put(MANIFEST, text({ ...(await w.raw()), id: options.id }));
  }

  const tree = options.tree ?? theirTree();
  const aside = inner.join(root, 'proj-old');
  const s: Scene = {
    w,
    one: await w.open(),
    inner,
    root,
    dir: w.dir,
    aside,
    theirs: tree,
    async swap() {
      await moveDir(inner, w.dir, aside);
      await lay(inner, w.dir, tree);
    },
    async back() {
      await moveDir(inner, w.dir, inner.join(root, 'proj-new'));
      await moveDir(inner, aside, w.dir);
    },
    now: () => treeOf(inner, w.dir),
    async intact() {
      expect(await treeOf(inner, w.dir)).toEqual(tree);
      const raw = JSON.parse(Buffer.from(tree[MANIFEST]!, 'latin1').toString()) as {
        id: string;
        name: string;
        schemas: { id: string }[];
      };
      const tap = new Tap(inner);
      const project = ok(await openProject(tap, w.dir));

      expect(project.manifest).toMatchObject(raw);

      for (const { id } of raw.schemas) {
        const file = raw.schemas.find((e) => e.id === id) as unknown as { file: string };
        const content = JSON.parse(Buffer.from(tree[file.file]!, 'latin1').toString()) as object;

        if ('formatVersion' in content) {
          expect(ok(await loadSchema(tap, project, id)).id).toBe(id);
        }
      }

      expect(await treeOf(inner, w.dir)).toEqual(tree);
    },
  };

  return s;
}

type Answer = { ok: boolean; error?: { code: string; path?: string }; isWritten?: boolean };
export type Act = (one: Window) => Promise<Answer>;
/** The ten actions of S-1. */
export const ACTS: Record<string, Act> = {
  'saves X': (one) => one.save(X.id, 'edit'),
  'saves Z': (one) => one.save(Z.id, 'edit'),
  'creates W': (one) => one.create('w'),
  'renames X': (one) => one.rename(X.id, 'New'),
  'renames Z': (one) => one.rename(Z.id, 'New'),
  'deletes X': (one) => one.drop(X.id),
  'deletes Z': (one) => one.drop(Z.id),
  'writes the contracts of X': (one) => one.contracts(X.id, '/edit'),
  'writes the contracts of Z': (one) => one.contracts(Z.id, '/edit'),
  'starts the contracts of X over': (one) => one.startOver(X.id),
};
export const ofContracts = (label: string) => label.includes('contracts');
/** The whole answer of the refusal: nothing else is said, no copy, nothing written. */
export const refusal = (s: Scene, label = ''): object => ({
  ok: false,
  error: { code: 'project_mismatch', path: s.w.path(MANIFEST) },
  ...(ofContracts(label) ? { isWritten: false, aside: null } : {}),
});
export const callsOf = (s: Scene) =>
  s.one.st.log.map((c) => `${c.op} ${c.path.slice(s.dir.length + 1)}`);
export { T0 };
