// @vitest-environment node
// Deleting a schema removes only what is its own: `id` and `schemaId` inside a file say whose it is, not its name.
// Files are written and read past the scripted layer. See docs/code/storage.md, "File names and owners".
import { afterEach, expect } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project } from '@/common/types/storage/projects/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createTauriStorage } from '@/storage/adapters/tauri';
import { fake } from '@/storage/adapters/tauri/fake-plugin-fs';
import { createProject, deleteSchema, openProject } from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createDiskBackend } from '@tests/storage/support';
import { FIRST_DAY } from '@/storage/testing/clock';
import { unwrap } from '@/storage/testing/results';
import type { ManifestPair } from '@tests/storage/contracts/support';
import { type Content, bytesOf, hex, type Files } from './documents';

export const at = { now: () => new Date(FIRST_DAY) };

/** The scripted storage that also hands on `fileId`, where the inner storage has one. */
class Watched extends ScriptedStorage {
  fileId?: (path: string) => Promise<string | null>;
  constructor(inner: StorageAdapter) {
    super(inner);

    if (inner.fileId !== undefined) {
      this.fileId = (path) => inner.fileId!(path);
    }
  }
}

/** Memory where every file has an id of its own, except the names of `sameAs`: they have the id of another file. */
export class MemoryWithIds extends MemoryStorage {
  readonly sameAs = new Map<string, string>();
  async fileId(path: string): Promise<string | null> {
    const isPresent = await this.exists(path);

    return isPresent ? `mem:${this.sameAs.get(path) ?? path}` : null;
  }
}

const cleanups: (() => Promise<void>)[] = [];

/** A disk world leaves its folder behind: the test file that calls this removes it after every test. */
export function removeWorldsAfterEach(): void {
  afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) {
      await cleanup();
    }
  });
}

export type Kind = 'memory' | 'memory, an id for every file' | 'tauri adapter' | 'disk';

export class World {
  constructor(
    readonly storage: Watched,
    readonly dir: string,
  ) {}
  path(name: string): string {
    return this.storage.join(this.dir, 'schemas', name);
  }
  get manifest(): string {
    return this.storage.join(this.dir, 'project.json');
  }
  put(name: string, content: Content): Promise<void> {
    return this.storage.inner.writeBytes(this.path(name), bytesOf(content));
  }
  async names(): Promise<string[]> {
    return (await this.storage.inner.list(this.storage.join(this.dir, 'schemas')))
      .map((entry) => entry.name)
      .sort();
  }
  async expectOnly(files: Files): Promise<void> {
    expect(await this.names()).toEqual(Object.keys(files).sort());

    for (const [name, content] of Object.entries(files)) {
      expect(hex(await this.storage.inner.readBytes(this.path(name))), name).toBe(
        hex(bytesOf(content)),
      );
    }
  }
  async raw(): Promise<{ schemas: { id: string; file: string }[] }> {
    return JSON.parse(await this.storage.inner.readText(this.manifest));
  }
  async entries(): Promise<ManifestPair[]> {
    return (await this.raw()).schemas.map((schema) => [schema.id, schema.file] as const);
  }
  /** `project.json` written past the application, as another program would. */
  async writeEntries(entries: readonly ManifestPair[]): Promise<void> {
    const manifest = await this.raw();

    manifest.schemas = entries.map(([id, file]) => ({ id, file, name: `Schema ${id}` }));
    await this.storage.inner.writeText(this.manifest, JSON.stringify(manifest, null, 2));
  }
  /** The project as `project.json` has it now, read without the application. */
  async inMemory(): Promise<Project> {
    return { dir: this.dir, manifest: (await this.raw()) as never };
  }
  async open(): Promise<Project> {
    return unwrap(await openProject(this.storage, this.dir));
  }
  /** Deletes the schema and checks that it is gone from `project.json`. */
  async drop(id = 'sch_a', project?: Project): Promise<Project> {
    const done = unwrap(
      await deleteSchema(
        { adapter: this.storage, project: project ?? (await this.inMemory()) },
        id,
        at,
      ),
    );

    expect((await this.entries()).map(([entry]) => entry)).not.toContain(id);
    expect(done.manifest.schemas.map((entry) => entry.id)).not.toContain(id);

    return done;
  }
  /** The calls since the world was made, as `op path`, the project folder cut off. */
  calls(): string[] {
    return this.storage.log.map((call) =>
      `${call.op} ${call.path.slice(this.dir.length + 1)}`.trim(),
    );
  }
  readsOf(file: string): number {
    return this.calls().filter((call) => /^read/.test(call) && call.endsWith(` ${file}`)).length;
  }
  touching(name: string): string[] {
    return this.calls().filter((call) => call.endsWith(` schemas/${name}`));
  }
}

/** A project with `entries` and exactly `files` in `schemas/`. */
export async function createWorld(
  kind: Kind,
  entries: readonly ManifestPair[],
  files: Files,
): Promise<World> {
  let inner: StorageAdapter;
  let root = '/work';

  if (kind === 'disk') {
    const backend = await createDiskBackend();

    cleanups.push(backend.cleanup);
    inner = backend.adapter;
    root = backend.root;
  } else if (kind === 'tauri adapter') {
    fake.reset();
    inner = createTauriStorage();
  } else {
    inner = kind === 'memory' ? new MemoryStorage() : new MemoryWithIds();
    await inner.mkdir(root);
  }

  const { dir } = unwrap(await createProject(inner, { root, name: 'Proj' }, at));
  const world = new World(new Watched(inner), dir);

  await world.writeEntries(entries);
  await inner.mkdir(world.storage.join(dir, 'schemas'));

  for (const [name, content] of Object.entries(files)) {
    await world.put(name, content);
  }

  await world.expectOnly(files);
  world.storage.log.length = 0;

  return world;
}
