import { fireEvent, screen, waitFor } from '@testing-library/react';
import { expect } from 'vitest';
import type { ProjectSession } from '@/common/types/features/editor/session/project-session';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { STORAGE_OP } from '@/common/constants/storage/storage-op';

export function sessionState(session: ProjectSession) {
  return session.getSnapshot();
}

export function holdManifestWrite(storage: ScriptedStorage) {
  return storage.hold(STORAGE_OP.writeText, (path) => path.endsWith('/project.json'));
}

export function pressRedoKeys() {
  return fireEvent.keyDown(document, { key: 'Z', code: 'KeyZ', ctrlKey: true, shiftKey: true });
}

export function pressUndoKeys() {
  return fireEvent.keyDown(document, { key: 'z', code: 'KeyZ', ctrlKey: true });
}

export function isSheetUp() {
  return document.querySelector('.react-flow') !== null;
}

export async function enterContractsView() {
  fireEvent.click(screen.getByTestId('contracts-entry'));
  await waitFor(() => expect(screen.queryByTestId('contracts-pending')).not.toBeNull());
  await waitFor(() => expect(isSheetUp()).toBe(false));
}

/** The wait of that reversal is over: what must not happen after it is looked at only then. */
export async function expectWaitOver(wait: Promise<unknown>) {
  let isOver = false;
  const done = () => {
    isOver = true;
  };

  void wait.then(done, done);
  await waitFor(() => expect(isOver, 'the wait of the reversal is over').toBe(true));
}
