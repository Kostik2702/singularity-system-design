import { describe, expect, it } from 'vitest';
import type { SchemaFile } from '../../model';
import { MemoryStorage } from '../adapters/memory/memory-storage';
import { StorageError } from '../errors';
import {
  createProject,
  createSchema,
  deleteSchema,
  loadSchema,
  openProject,
  renameSchema,
  saveSchema,
  trackProjectWrite,
} from './index';
import type { Project, ProjectResult } from './index';

const NOW = { now: () => new Date('2026-01-01T00:00:00.000Z') };

interface Gate {
  reached: Promise<void>;
  release: () => void;
}

/** A storage whose next write to a matching path can be held by the test and can be made to fail. */
class HoldingStorage extends MemoryStorage {
  private holds: { match: (path: string) => boolean; enter: () => void; open: Promise<void> }[] =
    [];
  private failures: ((path: string) => boolean)[] = [];

  /** The next write to a path under `prefix` starts, reports it through `reached`, and ends at `release()`. */
  hold(prefix: string): Gate {
    let enter = () => {};
    let release = () => {};
    const reached = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const open = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.holds.push({ match: (path) => path.startsWith(prefix), enter, open });
    return { reached, release };
  }

  /** The next write to a path under `prefix` fails. */
  failWriteAt(prefix: string): void {
    this.failures.push((path) => path.startsWith(prefix));
  }

  override async writeText(path: string, text: string): Promise<void> {
    const failAt = this.failures.findIndex((matches) => matches(path));
    if (failAt >= 0) {
      this.failures.splice(failAt, 1);
      throw new StorageError('io', 'injected write failure', { path });
    }
    const holdAt = this.holds.findIndex((entry) => entry.match(path));
    if (holdAt >= 0) {
      const [held] = this.holds.splice(holdAt, 1);
      held!.enter();
      await held!.open;
    }
    return super.writeText(path, text);
  }
}

function unwrap<T>(result: ProjectResult<T>): T {
  if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result.error)}`);
  return result.value;
}

/** Settles when it has settled; `isSettled()` is false until then. For asserting that something is still waiting. */
function track<T>(promise: Promise<T>): { promise: Promise<T>; isSettled: () => boolean } {
  let settled = false;
  const watched = promise.finally(() => {
    settled = true;
  });
  watched.catch(() => undefined);
  return { promise: watched, isSettled: () => settled };
}

/** Lets everything ready to run in microtasks run, and the timers of the memory storage that are zero. */
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function setup(storage: HoldingStorage, name = 'Chat') {
  const created = unwrap(await createProject(storage, '/projects', name, NOW));
  const first = unwrap(await createSchema(storage, created, 'Sheet', NOW));
  return { project: first.project, schema: first.schema };
}

const renamed = (schema: SchemaFile, name: string): SchemaFile => ({ ...schema, name });

describe('the write queue of a project', () => {
  it('openProject and loadSchema wait for a write that is still running and return what it wrote', async () => {
    const storage = new HoldingStorage();
    const { project, schema } = await setup(storage);
    const gate = storage.hold(`${project.dir}/schemas/`);

    const saving = saveSchema(storage, project, renamed(schema, 'Written'), NOW);
    await gate.reached;
    const opening = track(openProject(storage, project.dir));
    const loading = track(loadSchema(storage, project, schema.id));
    await tick();
    expect(opening.isSettled()).toBe(false);
    expect(loading.isSettled()).toBe(false);

    gate.release();
    unwrap(await saving);
    const opened = unwrap(await opening.promise);
    expect(opened.manifest.schemas[0]?.name).toBe('Written');
    expect(unwrap(await loading.promise).name).toBe('Written');
  });

  it('keeps the order of the calls: of two writes started one after the other the last one wins', async () => {
    const storage = new HoldingStorage();
    const { project, schema } = await setup(storage);
    const gate = storage.hold(`${project.dir}/schemas/`);

    const first = saveSchema(storage, project, renamed(schema, 'First'), NOW);
    await gate.reached;
    const second = saveSchema(storage, project, renamed(schema, 'Second'), NOW);
    gate.release();
    unwrap(await first);
    unwrap(await second);

    expect(unwrap(await loadSchema(storage, project, schema.id)).name).toBe('Second');
    expect(unwrap(await openProject(storage, project.dir)).manifest.schemas[0]?.name).toBe(
      'Second',
    );
  });

  it('a read sees the writes of every kind queued before it, in the order of the calls', async () => {
    const storage = new HoldingStorage();
    const { project, schema } = await setup(storage);
    const gate = storage.hold(`${project.dir}/schemas/`);

    const saving = saveSchema(storage, project, renamed(schema, 'Saved'), NOW);
    await gate.reached;
    const creating = createSchema(storage, project, 'Second sheet', NOW);
    const renaming = renameSchema(storage, project, schema.id, 'Renamed', NOW);
    const reading = openProject(storage, project.dir);
    gate.release();
    await Promise.all([saving, creating, renaming]);

    const manifest = unwrap(await reading).manifest;
    expect(manifest.schemas.map((entry) => entry.name)).toEqual(['Renamed', 'Second sheet']);
  });

  it('deleteSchema is queued as well: a read started after it does not see the schema', async () => {
    const storage = new HoldingStorage();
    const { project, schema } = await setup(storage);
    const gate = storage.hold(`${project.dir}/schemas/`);

    const saving = saveSchema(storage, project, renamed(schema, 'Saved'), NOW);
    await gate.reached;
    const deleting = deleteSchema(storage, project, schema.id, NOW);
    const reading = openProject(storage, project.dir);
    gate.release();
    await Promise.all([saving, deleting]);

    expect(unwrap(await reading).manifest.schemas).toEqual([]);
  });

  it('a hung write of project A does not make project B wait, for a read or a write', async () => {
    const storage = new HoldingStorage();
    const a = await setup(storage, 'Alpha');
    const b = await setup(storage, 'Beta');
    const gate = storage.hold(`${a.project.dir}/schemas/`);

    const hungWrite = track(saveSchema(storage, a.project, renamed(a.schema, 'Hung'), NOW));
    await gate.reached;
    const hungRead = track(openProject(storage, a.project.dir));

    unwrap(await saveSchema(storage, b.project, renamed(b.schema, 'Free'), NOW));
    expect(unwrap(await loadSchema(storage, b.project, b.schema.id)).name).toBe('Free');
    expect(unwrap(await openProject(storage, b.project.dir)).manifest.schemas[0]?.name).toBe(
      'Free',
    );
    expect(hungWrite.isSettled()).toBe(false);
    expect(hungRead.isSettled()).toBe(false);

    gate.release();
    await hungWrite.promise;
    await hungRead.promise;
  });

  it('a failed write does not stop the queue: the next one runs, and the caller of the failed one gets the error', async () => {
    const storage = new HoldingStorage();
    const { project, schema } = await setup(storage);
    const gate = storage.hold(`${project.dir}/schemas/`);

    const holder = saveSchema(storage, project, renamed(schema, 'Held'), NOW);
    await gate.reached;
    // queued behind the held write; its schema file write is the next one in the folder and fails
    storage.failWriteAt(`${project.dir}/schemas/`);
    const failing = saveSchema(storage, project, renamed(schema, 'Failing'), NOW);
    const next = saveSchema(storage, project, renamed(schema, 'Next'), NOW);
    gate.release();

    unwrap(await holder);
    const failed = await failing;
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.error.code).toBe('io');
    unwrap(await next);
    expect(unwrap(await loadSchema(storage, project, schema.id)).name).toBe('Next');
  });

  it('a write that rejects is passed to its caller and the queue goes on', async () => {
    const storage = new HoldingStorage();
    const { project, schema } = await setup(storage);
    const throwing = {
      now: () => {
        throw new Error('clock failed');
      },
    };

    const broken = saveSchema(storage, project, renamed(schema, 'Broken'), throwing);
    const after = saveSchema(storage, project, renamed(schema, 'After'), NOW);

    await expect(broken).rejects.toThrow('clock failed');
    unwrap(await after);
    expect(unwrap(await loadSchema(storage, project, schema.id)).name).toBe('After');
  });

  it('a read does not wait for a write that is started after it', async () => {
    const storage = new HoldingStorage();
    const { project, schema } = await setup(storage);
    const gate = storage.hold(`${project.dir}/schemas/`);

    const reading = loadSchema(storage, project, schema.id);
    const later = saveSchema(storage, project, renamed(schema, 'Later'), NOW);
    await gate.reached; // the later write is held now
    const read = unwrap(await reading); // and the read still came back

    expect(read.name).toBe('Sheet');
    gate.release();
    unwrap(await later);
  });

  it('two storages do not share a queue even for the same path', async () => {
    const one = new HoldingStorage();
    const two = new HoldingStorage();
    const a = await setup(one);
    const b = await setup(two);
    const gate = one.hold(`${a.project.dir}/schemas/`);

    const hung = saveSchema(one, a.project, renamed(a.schema, 'Hung'), NOW);
    await gate.reached;
    expect(a.project.dir).toBe(b.project.dir);
    unwrap(await openProject(two, b.project.dir));

    gate.release();
    unwrap(await hung);
  });

  it('the queue is looked up by the normalised folder: a doubled slash is the same project', async () => {
    const storage = new HoldingStorage();
    const { project, schema } = await setup(storage);
    const gate = storage.hold(`${project.dir}/schemas/`);

    const saving = saveSchema(storage, project, renamed(schema, 'Written'), NOW);
    await gate.reached;
    const aliased: Project = { ...project, dir: `${project.dir}//` };
    const loading = track(loadSchema(storage, aliased, schema.id));
    await tick();
    expect(loading.isSettled()).toBe(false);

    gate.release();
    unwrap(await saving);
    expect(unwrap(await loading.promise).name).toBe('Written');
  });

  it('a tracked write that has not reached the storage yet is waited for by a read of its project only', async () => {
    const storage = new HoldingStorage();
    const a = await setup(storage, 'Alpha');
    const b = await setup(storage, 'Beta');
    let reachStorage = () => {};
    const later = new Promise<void>((resolve) => {
      reachStorage = resolve;
    });
    // a caller with a queue of its own: it decided to write, and calls `saveSchema` a moment later
    const outside = later.then(() =>
      saveSchema(storage, a.project, renamed(a.schema, 'Late'), NOW),
    );
    trackProjectWrite(storage, a.project.dir, outside);

    const reading = track(openProject(storage, a.project.dir));
    unwrap(await openProject(storage, b.project.dir));
    await tick();
    expect(reading.isSettled()).toBe(false);

    reachStorage();
    expect(unwrap(await reading.promise).manifest.schemas[0]?.name).toBe('Late');
  });

  it('a tracked write that rejects does not hold the readers back or break the queue', async () => {
    const storage = new HoldingStorage();
    const { project, schema } = await setup(storage);
    const failed = Promise.reject(new Error('the caller gave up'));
    trackProjectWrite(storage, project.dir, failed);
    failed.catch(() => undefined);

    expect(unwrap(await loadSchema(storage, project, schema.id)).name).toBe('Sheet');
    unwrap(await saveSchema(storage, project, renamed(schema, 'After'), NOW));
    expect(unwrap(await loadSchema(storage, project, schema.id)).name).toBe('After');
  });
});
