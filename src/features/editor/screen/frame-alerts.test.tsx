import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEditorStore, EditorProvider } from '../../../editor';
import { initI18n } from '../../../i18n';
import { blankSchema } from '../../../model/fixtures';
import { FrameAlerts } from './frame-alerts';
import type { Notice } from './errors';
import type { EditorSession, Session } from './use-editor-session';

beforeAll(() => initI18n('en'));
afterEach(cleanup);

function setup(
  notice: Notice | null,
  persistence: { status?: string; lastError?: Error | null } = {},
) {
  const report = vi.fn();
  const session = {
    store: createEditorStore(blankSchema({ id: 's', name: 'S' })),
    persistence: {
      status: persistence.status ?? 'saved',
      lastError: persistence.lastError ?? null,
      subscribe: () => () => {},
    },
  } as unknown as Session;
  render(
    <EditorProvider store={session.store}>
      <FrameAlerts model={{ notice, report } as unknown as EditorSession} session={session} />
    </EditorProvider>,
  );
  return { report };
}

describe('FrameAlerts', () => {
  it('no notice and a saved state: nothing', () => {
    setup(null);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('the message about the copy of the contracts file is a warning with the path, and closes', () => {
    const { report } = setup({ kind: 'contractsAside', path: '/p/a.contracts.bak.json' });
    const bar = screen.getByRole('status');
    expect(bar.textContent).toContain('/p/a.contracts.bak.json');
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(report).toHaveBeenCalledWith(null);
  });

  it('the message about "Start over" is the same warning bar with the path, and closes', () => {
    const { report } = setup({ kind: 'contractsStartedOver', path: '/p/a.contracts.bak.json' });
    expect(screen.getByRole('status').textContent).toContain('/p/a.contracts.bak.json');
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(report).toHaveBeenCalledWith(null);
  });

  it('any other notice is an alert bar', () => {
    setup({ kind: 'viewFailed' });
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('a failed write shows the text of the schema when the schema is unsaved', () => {
    const { report } = setup(null, { status: 'error', lastError: new Error('x') });
    expect(screen.getByRole('alert').textContent).toContain('Could not save the diagram.');
    expect(report).not.toHaveBeenCalled();
  });
});
