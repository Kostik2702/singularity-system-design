// @vitest-environment node
// The button of the bar below the screen, with loaded contracts and no edit: a save that writes only what is missing
// never replaces the own file of X on the disk.
import { describe, expect, it } from 'vitest';
import type { Project } from '@/common/types/storage/projects/project';
import { isLostBarShown } from '@/features/editor/screen/project-session';
import { contractsFileOf, saveSchema } from '@/storage/projects';
import {
  SCHEMA_X,
  SCHEMA_Z,
  at,
  contractsOf,
  memoryWorld,
  schemaOf,
  toJsonText,
} from '@tests/storage/stale-project/support';
import type { World } from '@tests/storage/stale-project/support';
import { CONTRACTS_PATH_X, createStage, waitUntil } from '@tests/editor/stale-project/stage';

async function out(world: World) {
  const sheet = await world.get(SCHEMA_X.file);
  const isThere = await world.has(CONTRACTS_PATH_X);
  const contracts = isThere ? await world.get(CONTRACTS_PATH_X) : null;

  await world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));
  await world.remove(SCHEMA_X.file);

  if (contracts !== null) {
    await world.remove(CONTRACTS_PATH_X);
  }

  return { sheet, contracts };
}

describe('S-12: loaded contracts, no edit: «Сохранить схему» writes both files', () => {
  it.each([true, false])('autosave %s', async (autosave) => {
    const stage = await createStage({ autosave });

    await stage.open().contracts.enter();
    const { contracts } = await out(stage.world);

    expect((await stage.session.rename(SCHEMA_Z.id, 'zed')).ok).toBe(true);
    expect(isLostBarShown(stage.session.getSnapshot(), { isAutosaveOn: autosave })).toBe(true);
    stage.session.saveLost();
    await waitUntil(() => expect(stage.status()).toBe('saved'));
    await waitUntil(async () => expect(await stage.world.has(CONTRACTS_PATH_X)).toBe(true));
    expect(JSON.parse(await stage.world.get(CONTRACTS_PATH_X))).toEqual(JSON.parse(contracts!));
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    const { returned, removed } = stage.session.getSnapshot();

    expect([returned, [...removed]]).toEqual([[], []]);
    // The next loss, with an edit, is told
    await out(stage.world);
    stage.move(77);
    await stage.save();
    expect(stage.session.getSnapshot().returned).toEqual([SCHEMA_X.id]);
  });
});

describe('G-44: `onlyGone`', () => {
  const mine = schemaOf(SCHEMA_X.id, SCHEMA_X.name, 'of the window');
  const theirs = toJsonText(schemaOf(SCHEMA_X.id, SCHEMA_X.name, 'of the disk'));
  const call = async (
    prepare: (world: World) => Promise<unknown>,
    { isOnlyGone }: { isOnlyGone: boolean } = { isOnlyGone: true },
  ) => {
    const world = await memoryWorld();
    const { storage, project } = await world.open();

    await prepare(world);
    const before = await world.snap();

    return {
      world,
      storage,
      project,
      before,
      run: (otherProject: Project = project) =>
        saveSchema({ adapter: storage, project: otherProject }, mine, {
          ...at,
          shouldWriteOnlyMissing: isOnlyGone,
        }),
    };
  };

  const drop = (world: World) =>
    world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));

  it('X is on the disk with other content: nothing is written', async () => {
    const stage = await call((world) => world.put(SCHEMA_X.file, theirs));

    expect((await stage.run()).ok).toBe(true);
    expect(await stage.world.snap()).toEqual(stage.before);
    // The control: without the option the same call writes
    const otherStage = await call((world) => world.put(SCHEMA_X.file, theirs), {
      isOnlyGone: false,
    });

    expect((await otherStage.run()).ok).toBe(true);
    expect(await otherStage.world.snap()).not.toEqual(otherStage.before);
  });

  it('X came back under another file name: that file stays, one entry', async () => {
    const stage = await call(async (world) => {
      await world.remove(SCHEMA_X.file);
      await world.put('schemas/x-9.json', theirs);
      await world.edit((all) =>
        all.map((entry) =>
          entry.id === SCHEMA_X.id ? { ...entry, file: 'schemas/x-9.json' } : entry,
        ),
      );
    });

    expect((await stage.run()).ok).toBe(true);
    expect(await stage.world.snap()).toEqual(stage.before);
  });

  it('X comes back under another file name between the two reads of project.json: that file stays', async () => {
    const stage = await call(async (world) => {
      await drop(world);
      await world.remove(SCHEMA_X.file);
    });

    stage.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, async () => {
      await stage.world.put('schemas/x-9.json', theirs);
      await stage.world.edit((all) => [
        { id: SCHEMA_X.id, name: SCHEMA_X.name, file: 'schemas/x-9.json' },
        ...all,
      ]);
    });

    expect((await stage.run()).ok).toBe(true);
    expect(await stage.world.get('schemas/x-9.json')).toBe(theirs);
    expect(
      (await stage.world.entries())
        .filter((entry) => entry.id === SCHEMA_X.id)
        .map((entry) => entry.file),
    ).toEqual(['schemas/x-9.json']);
    await stage.world.healthy();
  });

  it('X comes back under its own name after the write of the sheet: that file stays', async () => {
    const stage = await call(async (world) => {
      await drop(world);
      await world.remove(SCHEMA_X.file);
    });

    stage.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, async () => {
      await stage.world.put(SCHEMA_X.file, theirs);
      await stage.world.edit((all) => [
        { id: SCHEMA_X.id, name: SCHEMA_X.name, file: SCHEMA_X.file },
        ...all,
      ]);
    });

    expect((await stage.run()).ok).toBe(true);
    expect(await stage.world.get(SCHEMA_X.file)).toBe(theirs);
    await stage.world.healthy();
  });

  it.each(['gone with its entry', 'the entry is there'])(
    'the file is not: %s: it is written',
    async (what) => {
      const isGone = what.startsWith('gone');
      const stage = await call(async (world) => {
        await world.remove(SCHEMA_X.file);

        if (isGone) {
          await drop(world);
        }
      });

      const expected = isGone ? { ok: true, isLost: true } : { ok: true };

      expect(await stage.run()).toMatchObject(expected);
      expect(await stage.world.markIn(SCHEMA_X.id)).toBe('of the window');
      await stage.world.healthy();
    },
  );

  it('project.json cannot be read: a refusal; an own file stays', async () => {
    const stage = await call(async (world) => {
      await world.put(SCHEMA_X.file, theirs);
      await world.put('project.json', '<<<<<<< HEAD');
    });

    expect(await stage.run()).toMatchObject({ ok: false, error: { code: 'manifest_unreadable' } });
    expect(await stage.world.snap()).toEqual(stage.before);
  });

  it('another schema lies at the path of X: it stays, X goes beside', async () => {
    const other = toJsonText(schemaOf('sch_w', 'W', 'of W'));
    const stage = await call(async (world) => {
      await world.put(SCHEMA_X.file, other);
      await world.put(contractsFileOf(SCHEMA_X.file), toJsonText(contractsOf('sch_w')));
      await world.edit((all) => [
        ...all.filter((entry) => entry.id !== SCHEMA_X.id),
        { id: 'sch_w', name: 'W', file: SCHEMA_X.file },
      ]);
    });

    expect(await stage.run()).toMatchObject({ ok: true, isLost: true });
    expect(await stage.world.get(SCHEMA_X.file)).toBe(other);
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe('schemas/x-2.json');
    await stage.world.healthy();
  });
});
