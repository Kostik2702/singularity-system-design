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

// The chunk of the contracts view does not come: the editor stays on the schema.
vi.mock('./contracts-branch', () => {
  throw new Error('chunk failed');
});

vi.mock('@/canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/canvas')>();

  return { ...original, Canvas: () => <div data-testid="canvas" className="react-flow" /> };
});

beforeAll(() => initI18n('en'));
afterEach(cleanup);

function setup() {
  const store = createEditorStore(
    blankSchema({
      id: 's',
      name: 'S',
      nodes: [
        { id: 'a', type: 'service', name: 'A' },
        { id: 'b', type: 'service', name: 'B' },
      ],
      edges: [{ id: 'e', type: 'http', from: { node: 'a' }, to: { node: 'b' }, contractCount: 1 }],
      layout: { nodes: {}, edges: { e: { waypoints: [] } } },
    }),
  );
  const contracts = {
    enter: vi.fn(async () => {}),
    leave: vi.fn(),
    retry: vi.fn(async () => {}),
    startOver: vi.fn(async () => null),
    readForExport: vi.fn(),
  };
  const session = {
    key: 1,
    schemaId: 's',
    store,
    persistence: {
      status: 'saved',
      lastError: null,
      subscribe: () => () => {},
      hasUnsavedChanges: () => false,
    },
    contracts,
  } as unknown as Session;
  const report = vi.fn();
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

  return { contracts, report };
}

describe('SessionView: the code of the contracts view does not load', () => {
  it('stays on the schema, lets the read go, and says so', async () => {
    const { contracts, report } = setup();

    fireEvent.click(screen.getByTestId('contracts-entry'));
    await waitFor(() => expect(report).toHaveBeenCalledWith({ kind: 'viewFailed' }));
    expect(report).toHaveBeenCalledTimes(1);
    expect(contracts.enter).toHaveBeenCalledTimes(1);
    expect(contracts.leave).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('canvas')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: /^Contracts:/ })).toBeNull();
  });

  it('the button works again: a second try loads again and fails the same way', async () => {
    const { contracts, report } = setup();

    fireEvent.click(screen.getByTestId('contracts-entry'));
    await waitFor(() => expect(report).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId('contracts-entry'));
    await waitFor(() => expect(report).toHaveBeenCalledTimes(2));
    expect(contracts.enter).toHaveBeenCalledTimes(2);
    expect(contracts.leave).toHaveBeenCalledTimes(2);
  });
});
