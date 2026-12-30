// What the person does in the window of the stage and what the window says.
import { expect, vi } from 'vitest';
import type { createProjectSession } from '@/features/editor/screen/project-session';

type ProjectSession = ReturnType<typeof createProjectSession>;

function openOf(session: ProjectSession) {
  return session.getSnapshot().session!;
}

export function waitUntil(check: () => void | Promise<void>) {
  return vi.waitFor(check, { timeout: 5000, interval: 10 });
}

export function handsOf(session: ProjectSession) {
  const open = () => openOf(session);
  const editor = () => open().store.getState();
  const dispatch = (command: unknown) =>
    expect(editor().dispatch(command as never)).toMatchObject({ ok: true });

  return {
    open,
    editor,
    dispatch,
    retitle: (value: string) =>
      dispatch({
        type: 'setContractValue',
        edgeId: 'e_1',
        contractId: 'c_1',
        path: ['title'],
        value,
      }),
    move: (x: number) => dispatch({ type: 'moveNodes', moves: [{ id: 'n_1', x, y: 7 }] }),
    reverse: () => dispatch({ type: 'reverseEdge', id: 'e_1' }),
  };
}

export function answersOf(session: ProjectSession) {
  const open = () => openOf(session);

  return {
    status: () => open().persistence.status,
    error: () => {
      const { lastError } = open().persistence;

      return (lastError as { projectError?: { code: string; path?: string } } | null)?.projectError;
    },
    save: () => open().persistence.save(),
    question: () => session.getSnapshot().leaveQuestion,
    /** The person asks to leave for the projects; the question, once it is there. */
    async leave() {
      session.leave();
      await waitUntil(() => expect(session.getSnapshot().leaveQuestion).not.toBeNull());

      return session.getSnapshot().leaveQuestion!;
    },
  };
}
