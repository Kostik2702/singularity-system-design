import { describe, expect, it } from 'vitest';
import type { ProjectError } from '@/common/types/storage/project';
import '@/editor/core/contract-commands';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createProjectSession } from './project-session';

function settle() {
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

/** A project with `names` in the folders of `schemas/`, the first one open; autosave off. */
async function createStage(...names: string[]) {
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
    list: () => state().project.manifest.schemas.map((entry) => entry.name),
    /** Another window or git took these out of the project, record and file. */
    drop: async (...gone: string[]) => {
      const raw = JSON.parse(await storage.inner.readText(MANIFEST)) as {
        schemas: { id: string }[];
      };

      raw.schemas = raw.schemas.filter((schema) => !gone.some((name) => ids[name] === schema.id));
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
    const stage = await createStage('X', 'Y', 'Z');

    await stage.drop('X', 'Y');
    expect(await stage.session.rename(stage.ids['Z']!, 'Zed')).toEqual({ ok: true });
    // the record it has none of goes after those of the disk
    expect(stage.list()).toEqual(['Zed', 'X']);
    expect(stage.state().notice).toBeNull();
    expect(stage.removed().sort()).toEqual([stage.ids['X'], stage.ids['Y']].sort());
    stage.session.select(stage.ids['Z']!);

    for (let i = 0; i < 50 && stage.open().schemaId !== stage.ids['Z']; i += 1) {
      await settle();
    }

    expect(stage.list()).toEqual(['Zed']);
    expect(stage.state().returned).toEqual([]);
  });

  it('one that is back on disk is listed again after the next write', async () => {
    const stage = await createStage('X', 'Y');
    const manifest = await stage.storage.inner.readText(stage.MANIFEST);
    const textY = await stage.storage.inner.readText(stage.file('Y'));

    await stage.drop('Y');
    stage.edit();
    await stage.save();
    expect(stage.list()).toEqual(['X']);
    await stage.storage.inner.writeText(stage.MANIFEST, manifest);
    await stage.storage.inner.writeText(stage.file('Y'), textY);
    stage.edit('Again');
    await stage.save();
    expect(stage.list()).toEqual(['X', 'Y']);
    expect(stage.removed()).toEqual([]);
  });

  it('a refused opening tells of every lost schema, the open one too', async () => {
    const stage = await createStage('X', 'Y', 'Z');

    await stage.drop('X', 'Y');
    stage.session.select(stage.ids['Y']!);

    for (let i = 0; i < 50 && stage.state().notice === null; i += 1) {
      await settle();
    }

    expect(stage.error()).toMatchObject({ isRemoved: true });
    expect(stage.open().schemaId).toBe(stage.ids['X']);
    expect(stage.list()).toEqual(['X', 'Z']);
    expect(stage.removed()).toContain(stage.ids['X']);
  });
});

describe('the open schema comes back with a write of its sheet (G-25, G-30)', () => {
  it('one save: told once, until taken', async () => {
    const stage = await createStage('X', 'Y');

    await stage.drop('X');
    stage.edit();
    await stage.save();
    expect(stage.state().returned).toEqual([stage.ids['X']]);
    expect(stage.removed()).toEqual([]);
    stage.session.takeReturned(stage.ids['X']!);
    expect(stage.state().returned).toEqual([]);
  });

  it('project.json fails first: lost until the retry, then told', async () => {
    const stage = await createStage('X', 'Y');

    await stage.drop('X');
    stage.storage.failOn('writeText', { match: stage.MANIFEST, times: 2 });
    stage.edit();

    for (let attempt = 0; attempt < 2; attempt += 1) {
      await stage.save();
      expect(stage.state().returned).toEqual([]);
      expect(stage.removed()).toEqual([stage.ids['X']]);
    }

    await stage.save();
    expect(stage.state().returned).toEqual([stage.ids['X']]);
    expect(stage.removed()).toEqual([]);
  });

  it('another write of this window brings the written sheet back: told', async () => {
    const stage = await createStage('X', 'Y');

    await stage.drop('X');
    stage.storage.failOn('writeText', { match: stage.MANIFEST });
    stage.edit();
    await stage.save();
    await stage.session.rename(stage.ids['Y']!, 'Why');
    expect(stage.state().returned).toEqual([stage.ids['X']]);
  });

  it('put back from outside before the retry: nothing to tell (G-50)', async () => {
    const stage = await createStage('X', 'Y');
    const manifest = await stage.storage.inner.readText(stage.MANIFEST);

    await stage.drop('X');
    stage.storage.failOn('writeText', { match: stage.MANIFEST });
    stage.edit();
    await stage.save();
    await stage.storage.inner.writeText(stage.MANIFEST, manifest);
    await stage.save();
    expect(stage.open().persistence.status).toBe('saved');
    expect(stage.state().returned).toEqual([]);
    expect(stage.removed()).toEqual([]);
  });

  it('a record removed beside its own file comes back silently', async () => {
    const stage = await createStage('X', 'Y');
    const textX = await stage.storage.inner.readText(stage.file('X'));

    await stage.drop('X');
    await stage.storage.inner.writeText(stage.file('X'), textX);
    await stage.session.rename(stage.ids['Y']!, 'Why');
    expect(stage.list()).toEqual(['Why', 'X']);
    expect(stage.state().returned).toEqual([]);
  });
});

describe('after the open schema is deleted (FR-14)', () => {
  const removeOpen = async (stage: Awaited<ReturnType<typeof createStage>>) => {
    expect(await stage.session.remove(stage.open().schemaId)).toEqual({ ok: true });
  };

  it('a lost neighbour is passed over in silence', async () => {
    const stage = await createStage('X', 'Y', 'Z');

    await stage.drop('Y');
    await removeOpen(stage);
    expect(stage.open().schemaId).toBe(stage.ids['Z']);
    expect(stage.state().notice).toBeNull();
    expect(stage.list()).toEqual(['Z']);
  });

  it('one lost after the delete was written: the opening finds out and goes on', async () => {
    const stage = await createStage('X', 'Y', 'Z');
    const write = stage.storage.hold('remove', stage.file('X'));
    const done = stage.session.remove(stage.ids['X']!);

    await write.reached;
    await stage.drop('Y');
    write.release();
    await done;
    expect(stage.open().schemaId).toBe(stage.ids['Z']);
    expect(stage.state().notice).toBeNull();
    expect(stage.list()).toEqual(['Z']);
  });

  it('all the others lost: the empty project', async () => {
    const stage = await createStage('X', 'Y', 'Z');

    await stage.drop('Y', 'Z');
    await removeOpen(stage);
    expect(stage.state().session).toBeNull();
    expect(stage.list()).toEqual([]);
  });

  it('a damaged neighbour is told and nothing else is tried', async () => {
    const stage = await createStage('X', 'Y', 'Z');

    await stage.storage.inner.writeText(stage.file('Y'), 'not json');
    await removeOpen(stage);
    expect(stage.state().session).toBeNull();
    expect(stage.error()).toMatchObject({ code: 'corrupt' });
    expect(stage.list()).toEqual(['Y', 'Z']);
  });
});

describe('"Start over" tells why it was refused (FR-13, FR-25)', () => {
  async function blocked() {
    const stage = await createStage('X', 'Y');
    const { contracts } = stage.open();

    // a file that cannot be parsed: the block with "Start over"
    await stage.storage.inner.writeText(
      `${stage.state().project.dir}/schemas/x.contracts.json`,
      'no',
    );
    await contracts.enter();
    expect(stage.open().store.getState().contracts.kind).toBe('blocked');
    const told: ProjectError[] = [];
    const startOver = () => contracts.startOver((error) => told.push(error));

    return { ...stage, told, startOver };
  }

  it('lost: the refusal says so and the schema is marked', async () => {
    const stage = await blocked();

    await stage.drop('X');
    expect(await stage.startOver()).toBeNull();
    expect(stage.told).toMatchObject([{ isSchemaLost: true }]);
    expect(stage.removed()).toEqual([stage.ids['X']]);
  });

  it('a failed write is not told: the panel keeps its own words', async () => {
    const stage = await blocked();

    stage.storage.failOn('writeText', { match: (path) => path.endsWith('.contracts.json') });
    expect(await stage.startOver()).toBeNull();
    expect(stage.told).toEqual([]);
  });
});
