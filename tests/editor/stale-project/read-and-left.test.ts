// @vitest-environment node
// Another program puts its contracts between the write of the window and the ask for the mark that follows, so the
// window takes that mark for the one of its own file. The next save reads the file, does not know it and leaves it:
// from then on the mark says nothing, and the first edit after that must not go over the file unseen.
import { describe, expect, it } from 'vitest';
import { SCHEMA_X, SCHEMA_Z } from '@tests/storage/stale-project/support';
import { mine } from './move';
import { CONTRACTS_PATH_X, edited, expectSaved } from './stage';
import type { Stage } from './stage';

/** The window says "saved", `theirs` lies at the path under the mark the window remembers. */
async function racedStage(theirs: string): Promise<Stage> {
  const stage = await edited();

  stage.retitle('first');
  stage.storage.before({ op: 'fileMark', ends: CONTRACTS_PATH_X, nth: 2 }, () =>
    stage.world.put(CONTRACTS_PATH_X, theirs),
  );
  await stage.save();
  expectSaved(stage);
  await expectLeft(stage, theirs);
  stage.storage.log = [];

  return stage;
}

/** The file is what the other program put, no copy and no bar. */
async function expectLeft(stage: Stage, theirs: string) {
  const left = {
    there: await stage.world.get(CONTRACTS_PATH_X),
    copies: await stage.copies(),
    notice: stage.session.getSnapshot().notice,
  };

  expect(left).toEqual({ there: theirs, copies: [], notice: null });
}

/** "Saved", the edit is in the file, `theirs` in the only copy, and the bar names it as a file changed outside. */
async function expectCopied(stage: Stage, theirs: string) {
  expectSaved(stage);
  const names = await stage.copies();

  expect(names).toHaveLength(1);
  const file = `schemas/${names[0]}`;

  expect(await stage.world.get(file)).toBe(theirs);
  expect(stage.session.getSnapshot().notice).toEqual({
    kind: 'contractsAside',
    path: stage.world.path(file),
    isChanged: true,
  });
  expect(await stage.titleOnDisk()).toBe('second');
}

function expectRefused(stage: Stage, code: string) {
  expect({
    status: stage.status(),
    code: stage.error()?.code,
    hasUnsavedChanges: stage.open().persistence.hasUnsavedChanges(),
  }).toEqual({ status: 'error', code, hasUnsavedChanges: true });
}

/** The record of X goes and the sheet is edited: the contracts nobody edited are looked at with that save. */
async function saveWithoutRecord(stage: Stage) {
  await stage.dropEntry();
  stage.move(40);
  await stage.save();
  expect(stage.calls()).toContain(`readBytes ${CONTRACTS_PATH_X}`);
}

describe('contracts of another program that a save has read and left in place', () => {
  it('a newer version is refused again after an edit, the file is whole', async () => {
    const theirs = mine('theirs', { formatVersion: 99 });
    const stage = await racedStage(theirs);

    await saveWithoutRecord(stage);
    expectRefused(stage, 'newer_version');
    await expectLeft(stage, theirs);

    stage.retitle('second');
    await stage.save();

    expectRefused(stage, 'newer_version');
    expect(stage.error()?.path).toBe(stage.world.path(CONTRACTS_PATH_X));
    await expectLeft(stage, theirs);
  });

  it('left as it is under a schema that came back, it is copied before the first edit is written', async () => {
    const theirs = mine('theirs');
    const stage = await racedStage(theirs);
    const sheet = await stage.world.get(SCHEMA_X.file);

    await stage.dropEntry();
    await stage.world.remove(SCHEMA_X.file);
    await stage.session.rename(SCHEMA_Z.id, 'Z two');
    await stage.world.put(SCHEMA_X.file, sheet);
    await stage.save();
    expectSaved(stage);
    expect(stage.calls()).toContain(`readBytes ${CONTRACTS_PATH_X}`);
    await expectLeft(stage, theirs);

    stage.retitle('second');
    await stage.save();

    await expectCopied(stage, theirs);
  });

  it('not copied for a refusal of the disk, it is copied by the save of the next edit', async () => {
    const theirs = mine('theirs');
    const stage = await racedStage(theirs);

    stage.storage.break('writeBytes', '.bak.json');
    await saveWithoutRecord(stage);
    expectRefused(stage, 'io');
    await expectLeft(stage, theirs);
    stage.storage.mend();

    stage.retitle('second');
    await stage.save();

    await expectCopied(stage, theirs);
  });
});
