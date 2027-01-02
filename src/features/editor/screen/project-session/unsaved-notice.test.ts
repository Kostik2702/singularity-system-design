import { describe, expect, it } from 'vitest';
import { serializeContracts } from '@/storage/serialization';
import { nextTask } from '@/storage/testing/tasks';
import {
  createWorld,
  docOf,
  editTitle,
  moveNode,
} from '@/features/editor/screen/testing/contracts-world';

/** The files of another schema at the paths of the open one; `restore` puts the own ones back. */
async function openDamaged({ hasForeignSheet = false, hasForeignContracts = false } = {}) {
  const world = await createWorld({ hasSecond: true });
  const { storage, project, contractsPath, betaId } = world;
  const [sheetPath = '', otherPath = ''] = project.manifest.schemas.map((entry) =>
    storage.join(project.dir, entry.file),
  );
  const ownSheet = await storage.readText(sheetPath);
  const ownContracts = await storage.readText(contractsPath);
  const otherSheet = await storage.readText(otherPath);

  // The contracts are read while the file is the own one: what is foreign appears afterwards
  await world.open().contracts.enter();

  async function plantSheet() {
    await storage.writeText(sheetPath, otherSheet);
  }

  async function plantContracts() {
    await storage.writeText(contractsPath, serializeContracts(docOf(betaId)));
  }

  if (hasForeignSheet) {
    await plantSheet();
  }

  if (hasForeignContracts) {
    await plantContracts();
  }

  return {
    ...world,
    sheetPath,
    plantSheet,
    restoreSheet: () => storage.writeText(sheetPath, ownSheet),
    restoreContracts: () => storage.writeText(contractsPath, ownContracts),
  };
}

type Damaged = Awaited<ReturnType<typeof openDamaged>>;

async function leaveAndSave(world: Damaged) {
  world.session.leave();
  await nextTask();
  world.session.answerLeave('save');
  await nextTask();
}

async function save(world: Damaged) {
  await world.open().persistence.save();
  await nextTask();
}

function notice(world: Damaged) {
  return world.session.getSnapshot().notice;
}

const SCHEMA_ONLY = { kind: 'unsaved', windowOnlyPart: 'schema' };
const CONTRACTS_ONLY = { kind: 'unsaved', windowOnlyPart: 'contracts' };

async function refusedForBoth() {
  const world = await openDamaged({ hasForeignSheet: true, hasForeignContracts: true });

  moveNode(world);
  editTitle(world, 'Mine');
  await leaveAndSave(world);

  return world;
}

describe('the notice after a refused "Save" of the question about leaving', () => {
  it('names the schema when the sheet is only in the window', async () => {
    const world = await openDamaged({ hasForeignSheet: true });

    moveNode(world);
    await leaveAndSave(world);

    expect(notice(world)).toEqual(SCHEMA_ONLY);
  });

  it('names the schema when neither file is on disk', async () => {
    const world = await refusedForBoth();

    expect(notice(world)).toEqual(SCHEMA_ONLY);
  });

  it('names the contracts when only they are in the window', async () => {
    const world = await openDamaged({ hasForeignContracts: true });

    editTitle(world, 'Mine');
    await leaveAndSave(world);

    expect(notice(world)).toEqual(CONTRACTS_ONLY);
  });

  it('carries the contracts beside an edit of the sheet the disk refuses', async () => {
    const world = await openDamaged({ hasForeignContracts: true });

    moveNode(world);
    editTitle(world, 'Mine');
    world.storage.failOn('writeText', { match: world.sheetPath, times: Infinity });
    await leaveAndSave(world);

    expect(notice(world)).toEqual({ kind: 'unsaved', windowOnlyPart: 'contracts_with_sheet_edit' });
  });

  it('names no part when both files lie on disk', async () => {
    const world = await openDamaged();

    moveNode(world);
    world.storage.failOn('writeText', { match: world.sheetPath, times: Infinity });
    await leaveAndSave(world);

    expect(notice(world)).toStrictEqual({ kind: 'unsaved' });
  });
});

describe('the words of a standing notice', () => {
  it('turn to the contracts once a write has put the sheet down', async () => {
    const world = await refusedForBoth();

    await world.restoreSheet();
    await save(world);

    expect(notice(world)).toEqual(CONTRACTS_ONLY);
  });

  it('turn to the schema once a write finds the sheet foreign', async () => {
    const world = await openDamaged({ hasForeignContracts: true });

    editTitle(world, 'Mine');
    await leaveAndSave(world);
    await world.plantSheet();
    moveNode(world);

    await save(world);

    expect(notice(world)).toEqual(SCHEMA_ONLY);
  });

  it('turn to the usual ones when nothing is missing any more and something is unsaved', async () => {
    const world = await openDamaged({ hasForeignSheet: true });

    moveNode(world);
    await leaveAndSave(world);
    await world.restoreSheet();
    world.storage.failOn('writeText', {
      match: (path) => path.endsWith('project.json'),
      times: Infinity,
    });

    await save(world);

    expect(notice(world)).toStrictEqual({ kind: 'unsaved' });
  });

  it('go with the notice when everything is written', async () => {
    const world = await openDamaged({ hasForeignContracts: true });

    editTitle(world, 'Mine');
    await leaveAndSave(world);
    await world.restoreContracts();

    await save(world);

    expect(notice(world)).toBeNull();
  });

  it('stay while edits are made and nothing is written', async () => {
    const world = await refusedForBoth();
    const { store } = world.open();

    await world.restoreSheet();
    editTitle(world, 'Again');
    store.getState().undo();
    store.getState().redo();
    await nextTask();

    expect(notice(world)).toEqual(SCHEMA_ONLY);
  });

  it.each([
    ['a closed notice', null],
    ['another message', { kind: 'settings' } as const],
  ])('do not bring back or replace: %s', async (_name, shown) => {
    const world = await refusedForBoth();

    world.session.report(shown);
    await world.restoreSheet();

    await save(world);

    expect(notice(world)).toEqual(shown);
  });
});
