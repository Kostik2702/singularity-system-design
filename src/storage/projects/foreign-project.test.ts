// SSD-799: the folder of an open project holds another project by now, of the same folder name.
import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project } from '@/common/types/storage/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { loadSchema, createProject, createSchema, deleteSchema } from './projects';
import { renameSchema, saveSchema } from './projects';
import { saveContracts, setAsideContracts } from './contracts';

const DIR = '/p/chat';
const MANIFEST = `${DIR}/project.json`;
const SCHEMAS = `${DIR}/schemas`;

function docOf(schemaId: string): ContractsFile {
  return {
    formatVersion: 1,
    schemaId,
    edges: { e_1: [{ id: 'c_1', form: 'http', method: 'GET', path: '/a' }] },
  };
}

/** A `MemoryStorage` that runs `after` once, when a call it matches has been made. */
class Swapping extends MemoryStorage {
  trigger: { op: 'writeText' | 'readBytes' | 'mkdir'; path: string } | null = null;
  after: () => Promise<void> = async () => {};

  private async fire(op: string, path: string) {
    if (this.trigger?.op !== op || !path.startsWith(this.trigger.path)) {
      return;
    }

    this.trigger = null;
    await this.after();
  }
  override async writeText(path: string, text: string) {
    await super.writeText(path, text);
    await this.fire('writeText', path);
  }
  override async readBytes(path: string) {
    const bytes = await super.readBytes(path);

    await this.fire('readBytes', path);

    return bytes;
  }
  override async mkdir(path: string) {
    await super.mkdir(path);
    await this.fire('mkdir', path);
  }
}

/** Every file and folder of the project, each file with its text. */
async function tree(storage: StorageAdapter, dir = DIR): Promise<Record<string, string>> {
  const found: Record<string, string> = {};

  for (const entry of await storage.list(dir)) {
    const path = storage.join(dir, entry.name);

    if (entry.kind === 'dir') {
      Object.assign(found, { [path]: '' }, await tree(storage, path));
    } else {
      found[path] = await storage.readText(path);
    }
  }

  return found;
}

/** A project "Chat" with the schemas named, each with contracts. */
async function chat(storage: StorageAdapter, names: string[]) {
  let project: Project = unwrap(await createProject(storage, { root: '/p', name: 'Chat' }));
  const ids: string[] = [];

  for (const name of names) {
    const made = unwrap(await createSchema({ adapter: storage, project }, name));
    const id = made.schema.id;

    ids.push(id);
    const saved = await saveContracts(
      { adapter: storage, project: made.project },
      { schemaId: id, doc: docOf(id), base: { kind: 'absent' } },
    );

    if (!saved.ok) {
      throw new Error(saved.error.code);
    }

    project = saved.value.project;
  }

  return { project, ids };
}

/** The files of `from` take the place of those in the folder. */
async function put(storage: StorageAdapter, files: Record<string, string>) {
  for (const [path, text] of Object.entries(await tree(storage))) {
    if (text !== '') {
      await storage.remove(path);
    }
  }

  for (const [path, text] of Object.entries(files)) {
    if (text !== '') {
      await storage.writeText(path, text);
    }
  }
}

/** The old project, open in a window, and the files of the new one, whose schema Y lies in `x.json`. */
async function setup() {
  const storage = new Swapping();
  const old = await chat(storage, ['X', 'Z']);
  const [idX, secondId] = old.ids as [string, string];
  const other = new MemoryStorage();
  const made = await chat(other, ['X']);
  const theirs = await tree(other);
  const swap = () => put(storage, theirs);

  return { storage, project: old.project, x: idX, z: secondId, theirs, swap, y: made.ids[0]! };
}

type Context = Awaited<ReturnType<typeof setup>>;

const writers: Record<string, (context: Context) => Promise<{ ok: boolean }>> = {
  'save X': async (context) =>
    saveSchema(
      { adapter: context.storage, project: context.project },
      unwrap(await loadedBefore(context, context.x)),
    ),
  'save Z, its file gone': async (context) =>
    saveSchema(
      { adapter: context.storage, project: context.project },
      unwrap(await loadedBefore(context, context.z)),
    ),
  create: (context) => createSchema({ adapter: context.storage, project: context.project }, 'W'),
  'rename X': (context) =>
    renameSchema(
      { adapter: context.storage, project: context.project },
      { schemaId: context.x, name: 'New' },
    ),
  'rename Z, its file gone': (context) =>
    renameSchema(
      { adapter: context.storage, project: context.project },
      { schemaId: context.z, name: 'New' },
    ),
  'delete X': (context) =>
    deleteSchema({ adapter: context.storage, project: context.project }, context.x),
  'write contracts of X': (context) =>
    saveContracts(
      { adapter: context.storage, project: context.project },
      { schemaId: context.x, doc: docOf(context.x), base: { kind: 'ours' } },
    ),
  'start over X': (context) =>
    setAsideContracts({ adapter: context.storage, project: context.project }, context.x),
};

/** The schemas the window holds, read before the swap, by id. */
const held = new Map<string, Awaited<ReturnType<typeof loadSchema>>>();

async function loadedBefore(_: Context, id: string) {
  return held.get(id)!;
}

async function swapped() {
  const context = await setup();

  held.set(context.x, await loadSchema(context.storage, context.project, context.x));
  held.set(context.z, await loadSchema(context.storage, context.project, context.z));
  await context.swap();

  return context;
}

function refused(contracts: boolean) {
  return {
    ok: false,
    error: { code: 'project_mismatch', path: MANIFEST },
    ...(contracts ? { isWritten: false, aside: null } : {}),
  };
}

describe('another project in the folder (SSD-799)', () => {
  it.each(Object.keys(writers))('%s: refused, the folder is as it was', async (name) => {
    const context = await swapped();
    const before = await tree(context.storage);
    const result = await writers[name]!(context);

    expect(result).toStrictEqual(refused(/contracts|start/.test(name)));
    expect(await tree(context.storage)).toStrictEqual(before);
  });

  it.each(['x', 'z'] as const)('open %s: the other project is told', async (key) => {
    const context = await swapped();

    expect(await loadSchema(context.storage, context.project, context[key])).toStrictEqual(
      refused(false),
    );
  });

  it.each(['{broken', '{"formatVersion":99}'])('open a schema file %s of theirs', async (text) => {
    const context = await swapped();

    await context.storage.writeText(`${SCHEMAS}/x.json`, text);
    expect(await loadSchema(context.storage, context.project, context.x)).toStrictEqual(
      refused(false),
    );
  });

  it('open a missing file of the own project: not_found, as before', async () => {
    const context = await setup();

    await context.storage.remove(`${SCHEMAS}/x.json`);
    const result = await loadSchema(context.storage, context.project, context.x);

    expect(result.ok ? null : result.error.code).toBe('not_found');
  });

  it('an id that differs in case is another project', async () => {
    const context = await swapped();
    const manifest = { ...context.project.manifest, id: context.project.manifest.id.toUpperCase() };

    await context.storage.writeText(MANIFEST, JSON.stringify(manifest));
    expect(await writers['save X']!(context)).toStrictEqual(refused(false));
  });

  it('the same id is the same project, whatever else the file says', async () => {
    const context = await setup();
    const manifest = { ...context.project.manifest, name: 'Renamed', schemas: [] };

    await context.storage.writeText(MANIFEST, JSON.stringify(manifest));
    expect(
      (await createSchema({ adapter: context.storage, project: context.project }, 'W')).ok,
    ).toBe(true);
  });

  it.each([
    [null, 'ok'],
    ['{broken', 'manifest_unreadable'],
  ])('project.json %s: the rules of before', async (text, answer) => {
    const context = await setup();
    const schema = unwrap(await loadSchema(context.storage, context.project, context.x));

    if (text === null) {
      await context.storage.remove(MANIFEST);
    } else {
      await context.storage.writeText(MANIFEST, text);
    }

    const result = await saveSchema({ adapter: context.storage, project: context.project }, schema);

    expect(result.ok ? 'ok' : result.error.code).toBe(answer);
  });
});

describe('the folder is swapped between two reads of project.json (SSD-799)', () => {
  const between: [string, (context: Context) => Promise<{ ok: boolean }>][] = [
    ['save X', writers['save X']!],
    ['rename X', writers['rename X']!],
    ['create', writers['create']!],
    ['write contracts of X', writers['write contracts of X']!],
    ['start over X', writers['start over X']!],
  ];

  it.each(between)('%s: nothing is written after the swap', async (name, run) => {
    const context = await setup();

    held.set(context.x, await loadSchema(context.storage, context.project, context.x));
    let after: Record<string, string> = {};

    context.storage.trigger = { op: 'writeText', path: `${SCHEMAS}/` };
    context.storage.after = async () => {
      await context.swap();
      after = await tree(context.storage);
    };

    const result = await run(context);

    expect(result).toMatchObject({ ok: false, error: { code: 'project_mismatch' } });
    expect(result).not.toHaveProperty('error.schemaLost');

    if (/contracts|start/.test(name)) {
      expect(result).toMatchObject({ isWritten: false });
    }

    if (name === 'start over X') {
      expect(result).toHaveProperty('aside', expect.any(String));
    }

    expect(await tree(context.storage)).toStrictEqual(after);
  });
});

describe('a project that appears in the folder being created (SSD-799)', () => {
  const foreign = JSON.stringify({
    formatVersion: 1,
    id: 'prj_theirs',
    name: 'Chat',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    schemas: [],
  });

  it.each([
    [foreign, 'project_mismatch'],
    ['{broken', 'manifest_unreadable'],
  ])('%s: refused, nothing of the folder is removed', async (text, code) => {
    const storage = new Swapping();

    storage.trigger = { op: 'mkdir', path: SCHEMAS };
    storage.after = () => storage.writeText(MANIFEST, text);
    const result = await createProject(storage, { root: '/p', name: 'Chat' });

    expect(result.ok ? null : result.error.code).toBe(code);
    expect(await tree(storage)).toStrictEqual({ [MANIFEST]: text, [SCHEMAS]: '' });
  });
});

// NFR-1: the check asks nothing of the disk on its own. These counts are those of the code before it.
describe('reads of project.json by operations that pass', () => {
  it.each([
    ['save X', 2],
    ['create', 2],
    ['rename X', 2],
    ['delete X', 1],
    ['write contracts of X', 2],
    ['start over X', 2],
  ])('%s: %i', async (name, reads) => {
    const context = await setup();

    held.set(context.x, await loadSchema(context.storage, context.project, context.x));
    const log = new ScriptedStorage(context.storage);

    expect((await writers[name]!({ ...context, storage: log as never })).ok).toBe(true);
    const made = log.log.filter((call) => call.op === 'readText' && call.path === MANIFEST);

    expect(made).toHaveLength(reads);
  });

  it.each([
    ['a schema that loads', 0],
    ['a schema whose file is gone', 1],
  ])('open %s: %i', async (name, reads) => {
    const context = await setup();

    if (name.includes('gone')) {
      await context.storage.remove(`${SCHEMAS}/x.json`);
    }

    const log = new ScriptedStorage(context.storage);

    await loadSchema(log, context.project, context.x);
    expect(log.log.filter((call) => call.path === MANIFEST)).toHaveLength(reads);
  });
});
