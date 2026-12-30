import { describe, expect, it } from 'vitest';
import type { ProjectError } from '@/common/types/storage/project';
import '@/editor/core/contract-commands';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createProjectSession } from './project-session';

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** A project with `names` in the folders of `schemas/`, the first one open; autosave off. */
async function stage(...names: string[]) {
  const storage = new ScriptedStorage(new MemoryStorage());
  let project = unwrap(await createProject(storage, { root: '/p', name: 'Chat' }));
  const ids: Record<string, string> = {};

  for (const name of names) {
    const made = unwrap(await createSchema({ adapter: storage, project }, name));

    project = made.project;
    ids[name] = made.schema.id;
  }

  const dir = project.dir;
  const MANIFEST = `${dir}/project.json`;
  const file = (name: string) => `${dir}/schemas/${name.toLowerCase()}.json`;
  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => false,
    onLeave: () => {},
  });

  session.start();

  for (let i = 0; i < 50 && session.getSnapshot().isLoading; i += 1) {
    await settle();
  }

  const state = () => session.getSnapshot();

  return {
    storage,
    session,
    ids,
    MANIFEST,
    file,
    state,
    open: () => state().session!,
    list: () => state().project.manifest.schemas.map((e) => e.name),
    /** Another window or git took these out of the project, record and file. */
    drop: async (...gone: string[]) => {
      const raw = JSON.parse(await storage.inner.readText(MANIFEST)) as {
        schemas: { id: string }[];
      };

      raw.schemas = raw.schemas.filter((e) => !gone.some((name) => ids[name] === e.id));
      await storage.inner.writeText(MANIFEST, JSON.stringify(raw));

      for (const name of gone) {
        await storage.inner.remove(file(name));
      }
    },
    edit: (name = 'Edited') =>
      state().session!.store.getState().dispatch({ type: 'renameSchema', name }),
    save: () => state().session!.persistence.save(),
    removed: () => [...state().removed],
    error: (): ProjectError | null => {
      const notice = state().notice;

      return notice !== null && 'error' in notice ? (notice.error as ProjectError) : null;
    },
  };
}

describe('lost schemas leave the list (SSD-835, FR-10)', () => {
  it('silently after a write; the open one stays until it is left', async () => {
    const s = await stage('X', 'Y', 'Z');

    await s.drop('X', 'Y');
    expect(await s.session.rename(s.ids['Z']!, 'Zed')).toEqual({ ok: true });
    // the record it has none of goes after those of the disk
    expect(s.list()).toEqual(['Zed', 'X']);
    expect(s.state().notice).toBeNull();
    expect(s.removed().sort()).toEqual([s.ids['X'], s.ids['Y']].sort());
    s.session.select(s.ids['Z']!);

    for (let i = 0; i < 50 && s.open().schemaId !== s.ids['Z']; i += 1) {
      await settle();
    }

    expect(s.list()).toEqual(['Zed']);
    expect(s.state().returned).toEqual([]);
  });

  it('one that is back on disk is listed again after the next write', async () => {
    const s = await stage('X', 'Y');
    const manifest = await s.storage.inner.readText(s.MANIFEST);
    const y = await s.storage.inner.readText(s.file('Y'));

    await s.drop('Y');
    s.edit();
    await s.save();
    expect(s.list()).toEqual(['X']);
    await s.storage.inner.writeText(s.MANIFEST, manifest);
    await s.storage.inner.writeText(s.file('Y'), y);
    s.edit('Again');
    await s.save();
    expect(s.list()).toEqual(['X', 'Y']);
    expect(s.removed()).toEqual([]);
  });

  it('a refused opening tells of every lost schema, the open one too', async () => {
    const s = await stage('X', 'Y', 'Z');

    await s.drop('X', 'Y');
    s.session.select(s.ids['Y']!);

    for (let i = 0; i < 50 && s.state().notice === null; i += 1) {
      await settle();
    }

    expect(s.error()).toMatchObject({ isRemoved: true });
    expect(s.open().schemaId).toBe(s.ids['X']);
    expect(s.list()).toEqual(['X', 'Z']);
    expect(s.removed()).toContain(s.ids['X']);
  });
});

describe('the open schema comes back with a write of its sheet (G-25, G-30)', () => {
  it('one save: told once, until taken', async () => {
    const s = await stage('X', 'Y');

    await s.drop('X');
    s.edit();
    await s.save();
    expect(s.state().returned).toEqual([s.ids['X']]);
    expect(s.removed()).toEqual([]);
    s.session.takeReturned(s.ids['X']!);
    expect(s.state().returned).toEqual([]);
  });

  it('project.json fails first: lost until the retry, then told', async () => {
    const s = await stage('X', 'Y');

    await s.drop('X');
    s.storage.failOn('writeText', { match: s.MANIFEST, times: 2 });
    s.edit();

    for (let attempt = 0; attempt < 2; attempt += 1) {
      await s.save();
      expect(s.state().returned).toEqual([]);
      expect(s.removed()).toEqual([s.ids['X']]);
    }

    await s.save();
    expect(s.state().returned).toEqual([s.ids['X']]);
    expect(s.removed()).toEqual([]);
  });

  it('another write of this window brings the written sheet back: told', async () => {
    const s = await stage('X', 'Y');

    await s.drop('X');
    s.storage.failOn('writeText', { match: s.MANIFEST });
    s.edit();
    await s.save();
    await s.session.rename(s.ids['Y']!, 'Why');
    expect(s.state().returned).toEqual([s.ids['X']]);
  });

  it('put back from outside before the retry: nothing to tell (G-50)', async () => {
    const s = await stage('X', 'Y');
    const manifest = await s.storage.inner.readText(s.MANIFEST);

    await s.drop('X');
    s.storage.failOn('writeText', { match: s.MANIFEST });
    s.edit();
    await s.save();
    await s.storage.inner.writeText(s.MANIFEST, manifest);
    await s.save();
    expect(s.open().persistence.status).toBe('saved');
    expect(s.state().returned).toEqual([]);
    expect(s.removed()).toEqual([]);
  });

  it('a record removed beside its own file comes back silently', async () => {
    const s = await stage('X', 'Y');
    const x = await s.storage.inner.readText(s.file('X'));

    await s.drop('X');
    await s.storage.inner.writeText(s.file('X'), x);
    await s.session.rename(s.ids['Y']!, 'Why');
    expect(s.list()).toEqual(['Why', 'X']);
    expect(s.state().returned).toEqual([]);
  });
});

describe('after the open schema is deleted (FR-14)', () => {
  const removeOpen = async (s: Awaited<ReturnType<typeof stage>>) => {
    expect(await s.session.remove(s.open().schemaId)).toEqual({ ok: true });
  };

  it('a lost neighbour is passed over in silence', async () => {
    const s = await stage('X', 'Y', 'Z');

    await s.drop('Y');
    await removeOpen(s);
    expect(s.open().schemaId).toBe(s.ids['Z']);
    expect(s.state().notice).toBeNull();
    expect(s.list()).toEqual(['Z']);
  });

  it('one lost after the delete was written: the opening finds out and goes on', async () => {
    const s = await stage('X', 'Y', 'Z');
    const write = s.storage.hold('remove', s.file('X'));
    const done = s.session.remove(s.ids['X']!);

    await write.reached;
    await s.drop('Y');
    write.release();
    await done;
    expect(s.open().schemaId).toBe(s.ids['Z']);
    expect(s.state().notice).toBeNull();
    expect(s.list()).toEqual(['Z']);
  });

  it('all the others lost: the empty project', async () => {
    const s = await stage('X', 'Y', 'Z');

    await s.drop('Y', 'Z');
    await removeOpen(s);
    expect(s.state().session).toBeNull();
    expect(s.list()).toEqual([]);
  });

  it('a damaged neighbour is told and nothing else is tried', async () => {
    const s = await stage('X', 'Y', 'Z');

    await s.storage.inner.writeText(s.file('Y'), 'not json');
    await removeOpen(s);
    expect(s.state().session).toBeNull();
    expect(s.error()).toMatchObject({ code: 'corrupt' });
    expect(s.list()).toEqual(['Y', 'Z']);
  });
});

describe('"Start over" tells why it was refused (FR-13, FR-25)', () => {
  async function blocked() {
    const s = await stage('X', 'Y');
    const { contracts } = s.open();

    // a file that cannot be parsed: the block with "Start over"
    await s.storage.inner.writeText(`${s.state().project.dir}/schemas/x.contracts.json`, 'no');
    await contracts.enter();
    expect(s.open().store.getState().contracts.kind).toBe('blocked');
    const told: ProjectError[] = [];
    const startOver = () => contracts.startOver((error) => told.push(error));

    return { ...s, told, startOver };
  }

  it('lost: the refusal says so and the schema is marked', async () => {
    const s = await blocked();

    await s.drop('X');
    expect(await s.startOver()).toBeNull();
    expect(s.told).toMatchObject([{ isSchemaLost: true }]);
    expect(s.removed()).toEqual([s.ids['X']]);
  });

  it('a failed write is not told: the panel keeps its own words', async () => {
    const s = await blocked();

    s.storage.failOn('writeText', { match: (path) => path.endsWith('.contracts.json') });
    expect(await s.startOver()).toBeNull();
    expect(s.told).toEqual([]);
  });
});
