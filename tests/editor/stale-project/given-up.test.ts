// @vitest-environment node
// The save of X without its entry was refused and the person left by "Don't save": the window writes nothing more.
// The next write of project.json returns the entry of an own file; "saved" after an edit means X is in the project.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isLostBarShown } from '@/features/editor/screen/project-session';
import { SCHEMA_D, SCHEMA_X, SCHEMA_Z } from '@tests/storage/stale-project/support';
import { MANIFEST, allWrites, discardBy, docOf, takeOut } from './move';
import { edited, until } from './stage';
import type { Stage } from './stage';

const SETTINGS = { autosave: false };

afterEach(() => vi.useRealTimers());

function listed(stage: Stage) {
  return stage.session.getSnapshot().project.manifest.schemas.map((entry) => entry.id);
}

function bar(stage: Stage) {
  return isLostBarShown(stage.session.getSnapshot(), SETTINGS.autosave);
}

/** The files named and the entry of X are gone; X is edited, the save is refused, "Don't save" on the way to Z. */
async function givenUp(files: readonly string[]) {
  const stage = await edited({ seeds: [SCHEMA_X, SCHEMA_Z, SCHEMA_D] });

  await takeOut(stage, files);
  stage.move(500);
  stage.storage.break('writeText', MANIFEST);
  await stage.save();
  expect(stage.status()).toBe('error');
  stage.storage.mend();
  const from = stage.storage.log.length;

  await discardBy.select(stage);

  return { stage, from };
}

async function openX(stage: Stage) {
  stage.session.select(SCHEMA_X.id);
  await until(() => expect(stage.open().schemaId).toBe(SCHEMA_X.id));
  await stage.open().contracts.enter();
  expect(docOf(stage)).not.toBeNull();
}

function onList(stage: Stage) {
  return stage.world.fileOf(SCHEMA_X.id);
}

function expectStillGone(stage: Stage, from: number) {
  expect(bar(stage)).toBe(true);
  expect(allWrites(stage, from)).toEqual([]);
}

async function expectReturned(stage: Stage) {
  expect(stage.status()).toBe('saved');
  expect(await onList(stage)).toBe(SCHEMA_X.file);
  expect(await stage.nodeOnDisk()).toEqual({ x: 500, y: 7 });
  expect(await stage.titleOnDisk()).toBe('loaded');
  expect(listed(stage)).toContain(SCHEMA_X.id);
  expect(bar(stage)).toBe(false);
}

describe('SSD-934 "Don’t save" after a refused save of a schema whose entry is gone', () => {
  it('the entry and x.json were taken: not in the list, the bar stands over X, "Save" returns it', async () => {
    const { stage, from } = await givenUp([SCHEMA_X.file]);

    expect(allWrites(stage, from)).toEqual([]);
    expect(listed(stage)).toEqual([SCHEMA_Z.id, SCHEMA_D.id]);
    expect(await onList(stage)).toBeUndefined();

    // the list has no row of X: only a call opens it, as in run 388 of the random model
    await openX(stage);
    expectStillGone(stage, from);
    expect(await onList(stage)).toBeUndefined();

    await stage.save();
    await expectReturned(stage);
  });

  it('the entry alone was taken: the next write of project.json returns it, the sheet is not touched', async () => {
    const { stage, from } = await givenUp([]);

    expect(allWrites(stage, from)).toEqual([]);
    expect(listed(stage)).toContain(SCHEMA_X.id);

    await openX(stage);
    expect(bar(stage)).toBe(false);
    expect(allWrites(stage, from)).toEqual([]);
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBeUndefined();

    const sheet = await stage.world.get(SCHEMA_X.file);

    expect(await stage.session.rename(SCHEMA_Z.id, 'New')).toEqual({ ok: true });
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    expect(await stage.world.get(SCHEMA_X.file)).toBe(sheet);
    expect(allWrites(stage, from)).not.toContain(`writeText ${SCHEMA_X.file}`);
    expect(stage.status()).toBe('saved');
  });

  it('X is edited anew: "saved" only with its entry in project.json', async () => {
    const { stage } = await givenUp([]);

    await openX(stage);
    stage.move(900);
    stage.storage.break('writeText', MANIFEST);
    await stage.save();
    expect(stage.status()).toBe('error');
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBeUndefined();

    stage.storage.mend();
    await stage.save();
    expect(stage.status()).toBe('saved');
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    expect(await stage.nodeOnDisk()).toEqual({ x: 900, y: 7 });
  });
});
