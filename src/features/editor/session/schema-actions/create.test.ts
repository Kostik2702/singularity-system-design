import { describe, expect, it } from 'vitest';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import { NODE_TYPE } from '@/common/constants/model/node-type';
import '@/editor/core/contract-commands';
import { blankSchema } from '@/model/fixtures';
import { createEdgeBetween, createNode } from '@/model/fixtures-graph';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema, saveSchema } from '@/storage/projects';
import { docOf, textOf } from '@/storage/projects/contracts/testing/room';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { nextTask } from '@/storage/testing/tasks';
import { createProjectSession } from '@/features/editor/screen/project-session';

function createLinkedSheet() {
  return blankSchema({
    nodes: [createNode('a', NODE_TYPE.service), createNode('b', NODE_TYPE.service)],
    edges: [createEdgeBetween('e_1', EDGE_TYPE.http, { from: 'a', to: 'b' })],
    layout: { nodes: { a: { x: 0, y: 0 }, b: { x: 200, y: 0 } }, edges: {} },
  });
}

async function until(isDone: () => boolean) {
  for (let i = 0; i < 50 && !isDone(); i += 1) {
    await nextTask();
  }
}

/**
 * The open sheet, its contracts loaded, its record gone. `isForeign`: its save was refused by a contracts file in its
 * place and the edit undone, else its contracts cannot be written.
 */
async function createRefusedStage({ isForeign } = { isForeign: true }) {
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = unwrap(await createProject(storage, { root: '/p', name: 'Chat' }));
  const made = unwrap(await createSchema({ adapter: storage, project: created }, 'Alpha'));
  // With a contract on an edge: an empty document would not be written at all
  const linked = { ...createLinkedSheet(), id: made.schema.id, name: made.schema.name };
  const project = unwrap(await saveSchema({ adapter: storage, project: made.project }, linked));
  const contracts = textOf(docOf(linked.id));

  await storage.writeText(`${project.dir}/schemas/alpha.contracts.json`, contracts);
  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => false,
    onLeave: () => {},
  });

  session.start();
  await until(() => !session.getSnapshot().isLoading);
  const open = session.getSnapshot().session;

  if (open === null) {
    throw new Error('no open schema');
  }

  const file = `${project.dir}/schemas/alpha.json`;
  const foreign = JSON.stringify({ formatVersion: 1, schemaId: open.schemaId, edges: {} });

  await open.contracts.enter();

  if (isForeign) {
    await storage.inner.writeText(file, foreign);
    open.store.getState().dispatch({ type: 'renameSchema', name: 'Edited' });
    await open.persistence.save();
    open.store.getState().undo();
  } else {
    // The contracts file is gone and cannot be written back beside the record that returns
    await storage.inner.remove(`${project.dir}/schemas/alpha.contracts.json`);
    storage.failOn('writeText', { match: (path) => path.endsWith('.contracts.json') });
    open.store.getState().dispatch({ type: 'renameSchema', name: 'Edited' });
  }

  const manifest = { ...project.manifest, schemas: [] };

  await storage.inner.writeText(`${project.dir}/project.json`, JSON.stringify(manifest));

  return { storage, session, open, file, foreign };
}

describe('a creation after "Don\'t save" of a sheet that stays refused', () => {
  it('opens the new schema and leaves the foreign file as it is', async () => {
    const stage = await createRefusedStage();

    const creation = stage.session.create('Gamma');

    await until(() => stage.session.getSnapshot().leaveQuestion !== null);
    stage.session.answerLeave('discard');
    await creation;
    await until(() => stage.session.getSnapshot().session?.schemaId !== stage.open.schemaId);

    const { project, session } = stage.session.getSnapshot();
    const opened = project.manifest.schemas.find((entry) => entry.id === session?.schemaId)?.name;

    expect(opened).toBe('Gamma');
    await expect(stage.storage.inner.readText(stage.file)).resolves.toBe(stage.foreign);
  });
});

describe('a creation after "Don\'t save" of contracts that cannot be written', () => {
  it('keeps the open schema when its sheet is not refused as foreign', async () => {
    const stage = await createRefusedStage({ isForeign: false });

    const creation = stage.session.create('Gamma');

    await until(() => stage.session.getSnapshot().leaveQuestion !== null);
    stage.session.answerLeave('discard');
    await creation;

    expect(stage.session.getSnapshot().session?.schemaId).toBe(stage.open.schemaId);
  });
});
