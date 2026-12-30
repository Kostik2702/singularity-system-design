import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { EditorSession } from '@/common/types/features/editor/session/editor-session';
import type { Session } from '@/common/types/features/editor/session/project-session';
import { createEditorStore } from '@/editor';
import { initI18n } from '@/i18n';
import { blankSchema } from '@/model/fixtures';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { ignoreCall } from '@/features/editor/test-support';
import { SessionView } from './session-view';

// The view loads and then fails to draw: the boundary takes the user back to the schema.
vi.mock('./contracts-branch', () => ({
  ContractsBranch: () => {
    throw new Error('view failed');
  },
}));

vi.mock('@/features/contracts', () => ({ ContractsScreen: () => null }));

vi.mock('@/canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/canvas')>();

  return { ...original, Canvas: () => <div data-testid="canvas" className="react-flow" /> };
});

beforeAll(() => initI18n('en'));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function createLinkedStore() {
  return createEditorStore(
    blankSchema({
      id: 's',
      name: 'S',
      nodes: [
        { id: 'a', type: 'service', name: 'A' },
        { id: 'b', type: 'service', name: 'B' },
      ],
      edges: [{ id: 'e', type: 'http', from: { node: 'a' }, to: { node: 'b' } }],
      layout: { nodes: {}, edges: { e: { waypoints: [] } } },
    }),
  );
}

describe('SessionView: the contracts view fails to draw', () => {
  it('back to the schema with the edge selected, the read let go, one notice', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = createLinkedStore();
    const leave = vi.fn();
    const report = vi.fn();
    const session = {
      key: 1,
      schemaId: 's',
      store,
      persistence: { status: 'saved', lastError: null, subscribe: () => () => {} },
      contracts: { enter: async () => {}, leave },
    } as unknown as Session;
    const model = {
      project: { manifest: { name: 'Chat', schemas: [{ id: 's', name: 'S', file: 's.json' }] } },
      session,
      isBusy: false,
      notice: null,
      report,
    } as unknown as EditorSession;

    render(
      <AppContextProvider value={fakeAppContext()}>
        <SessionView model={model} session={session} isAutosaveOn onToggleAutosave={ignoreCall} />
      </AppContextProvider>,
    );
    act(() => store.getState().select({ nodes: [], edges: ['e'] }));
    fireEvent.click(screen.getByTestId('contracts-entry'));
    await waitFor(() => expect(report).toHaveBeenCalledWith({ kind: 'viewFailed' }));
    expect(report).toHaveBeenCalledTimes(1);
    expect(leave).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByTestId('canvas')).toBeTruthy());
    expect(store.getState().selection).toEqual({ nodes: [], edges: ['e'] });
  });
});
