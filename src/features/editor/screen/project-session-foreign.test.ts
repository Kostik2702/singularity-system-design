// SSD-799, G-19: half of a reversal does not lock the user in a window whose folder holds another project.
import { describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '../../../storage/adapters/memory/memory-storage';
import { createProject, createSchema } from '../../../storage/projects';
import { createProjectSession } from './project-session';

const settleAll = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function halfSaved(folderId: string | null) {
  const storage = new MemoryStorage();
  const created = await createProject(storage, '/p', 'Chat');

  if (!created.ok) {
    throw new Error('setup');
  }

  const made = await createSchema(storage, created.value, 'Alpha');

  if (!made.ok) {
    throw new Error('setup');
  }

  const { project } = made.value;
  const onLeave = vi.fn();
  const session = createProjectSession({
    storage,
    initial: project,
    getAutosave: () => false,
    onLeave,
  });

  session.start();
  await settleAll();
  const { store, persistence } = session.getSnapshot().session!;

  store.getState().dispatch({ type: 'renameSchema', name: 'Edited' });
  store.setState({ linkedHalfSaved: true });
  const manifest = { ...project.manifest, id: folderId ?? project.manifest.id };

  await storage.writeText('/p/chat/project.json', JSON.stringify(manifest));

  if (folderId === null) {
    await storage.writeText('/p/chat/schemas/alpha.json', '{"id":"sch_no"}');
  }

  await persistence.saveAll();
  void session.leave();
  await settleAll();

  return { session, onLeave };
}

describe('half of a linked step and a save that failed (SSD-799)', () => {
  it('another project: "Don\'t save" is offered and lets go', async () => {
    const { session, onLeave } = await halfSaved('prj_theirs');

    expect(session.getSnapshot().leaveQuestion).not.toHaveProperty('linkedHalfSaved');
    session.answerLeave('discard');
    await settleAll();
    expect(onLeave).toHaveBeenCalledOnce();
  });

  it('another refusal: "Don\'t save" stays closed', async () => {
    const { session, onLeave } = await halfSaved(null);

    expect(session.getSnapshot().leaveQuestion).toHaveProperty('linkedHalfSaved', true);
    session.answerLeave('discard');
    await settleAll();
    expect(onLeave).not.toHaveBeenCalled();
  });
});
