// A schema that failed to open leaves the screen without a session: the bar of a copy is shown there too.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { EditorSession } from '@/common/types/features/editor/session/editor-session';
import type { ProjectSessionOptions } from '@/common/types/features/editor/session/project-session';
import { initI18n } from '@/i18n';
import { createScriptedStorage } from '@/storage/testing/scripted-storage';
import { Host, makeProject } from './testing/opened-screen';

const closeSheetAside = vi.fn();

vi.mock('@/features/editor/screen/use-editor-session', async (original) => {
  const real = await original<{
    useEditorSession: (options: ProjectSessionOptions) => EditorSession;
  }>();

  return {
    useEditorSession: (options: ProjectSessionOptions) => ({
      ...real.useEditorSession(options),
      sheetAside: { kind: 'sheetAside', name: 'Alpha', path: '/p/chat/schemas/alpha.bak.json' },
      closeSheetAside,
    }),
  };
});

beforeAll(() => initI18n('en'));
afterEach(cleanup);

describe('the screen with no diagram open', () => {
  it('shows the bar of the copy of a sheet and closes it by its own command', async () => {
    const storage = createScriptedStorage();
    const project = await makeProject(storage, ['Alpha']);

    storage.failOn('readText', { match: (path) => path.endsWith('/alpha.json'), times: Infinity });
    render(
      <Host storage={storage} project={project} autosave onBack={vi.fn()} onSettings={vi.fn()} />,
    );
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());

    const bar = await screen.findByRole('status');

    fireEvent.click(within(bar).getByRole('button', { name: 'Dismiss' }));

    expect(bar.textContent).toContain('/p/chat/schemas/alpha.bak.json');
    expect(closeSheetAside).toHaveBeenCalledOnce();
  });
});
