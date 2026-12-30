import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { RightColumn } from './right-column';

afterEach(cleanup);

/** A project session with one schema open, and a button in the right column beside it. */
async function openBesideColumn() {
  const storage = new MemoryStorage();
  const created = unwrap(await createProject(storage, { root: '/p', name: 'Chat' }));
  const { project } = unwrap(await createSchema({ adapter: storage, project: created }, 'Alpha'));
  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => true,
    onLeave: vi.fn(),
  });

  session.start();
  await vi.waitFor(() => expect(session.getSnapshot().session).not.toBeNull());
  render(
    <RightColumn>
      <button type="button">field action</button>
    </RightColumn>,
  );

  return session;
}

describe('a press on a control of the right column', () => {
  it('keeps the open schema when it starts a change of the schema list', async () => {
    const session = await openBesideColumn();
    const open = session.getSnapshot().session;

    fireEvent.mouseDown(screen.getByRole('button', { name: 'field action' }), { buttons: 1 });
    const creating = session.create('Gamma');

    fireEvent.mouseUp(document, { buttons: 0 });

    expect(await creating).toEqual({ ok: true });
    expect(session.getSnapshot().project.manifest.schemas).toHaveLength(2);
    expect(session.getSnapshot().session).toBe(open);
  });
});
