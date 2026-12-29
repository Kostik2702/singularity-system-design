import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EditorSession } from '../../../common/types/features/editor/editor-session';
import type { Session } from '../../../common/types/features/editor/project-session';

// An entry with the code of the view already loaded changes the view in the press itself (SSD-875).
// "Loaded" lives in the module of the screen: every test takes a fresh one, so none depends on another.
const chunk = vi.hoisted(() => ({ failures: 0 }));

vi.mock('./contracts-branch', () => ({
  ContractsBranch: ({ onExit }: { onExit(): void }) => (
    <button data-testid="contracts-view" onClick={onExit}>
      back
    </button>
  ),
}));
vi.mock('../../contracts', () => ({}));
vi.mock('../../../canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../canvas')>();

  return { ...original, Canvas: () => <div data-testid="canvas" className="react-flow" /> };
});

afterEach(() => {
  cleanup();
  chunk.failures = 0;
});

async function setup() {
  vi.resetModules();
  vi.doMock('./session-contracts', () => {
    if (chunk.failures > 0) {
      chunk.failures -= 1;

      throw new Error('chunk failed');
    }

    return {};
  });
  const { createEditorStore } = await import('../../../editor');
  const { initI18n } = await import('../../../i18n');
  const { blankSchema } = await import('../../../model/fixtures');
  const { AppContextProvider } = await import('../../app-context');
  const { fakeAppContext } = await import('../../app-context/test-support');
  const { SessionView } = await import('./session-view');

  await initI18n('en');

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
    busy: false,
    notice: null,
    report,
  } as unknown as EditorSession;

  render(
    <StrictMode>
      <AppContextProvider value={fakeAppContext()}>
        <SessionView model={model} session={session} autosave onToggleAutosave={() => {}} />
      </AppContextProvider>
    </StrictMode>,
  );
  act(() => store.getState().select({ nodes: [], edges: ['e'] }));

  return { contracts, report };
}

const enter = () => fireEvent.click(screen.getByTestId('contracts-entry'));
const view = () => screen.queryByTestId('contracts-view');

describe('SessionView: entry into the contracts with the code already loaded', () => {
  it('the first entry waits for the code', async () => {
    const { contracts } = await setup();

    enter();
    expect(view()).toBeNull();
    expect(contracts.enter).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(view()).not.toBeNull());
  });

  it('the next entry changes the view before the handler of the press returns', async () => {
    const { contracts } = await setup();

    enter();
    await waitFor(() => expect(view()).not.toBeNull());
    fireEvent.click(screen.getByTestId('contracts-view'));
    expect(view()).toBeNull();

    enter();
    expect(view()).not.toBeNull();
    expect(screen.queryByTestId('canvas')?.closest('[hidden]')).not.toBeNull();
    expect(contracts.enter).toHaveBeenCalledTimes(2);
  });

  it('a failed load is not taken for loaded: said once, the document let go, the next entry loads again', async () => {
    chunk.failures = 1;
    const { contracts, report } = await setup();

    enter();
    await waitFor(() => expect(report).toHaveBeenCalledWith({ kind: 'viewFailed' }));
    expect(contracts.leave).toHaveBeenCalledTimes(1);
    expect(view()).toBeNull();

    enter();
    expect(view()).toBeNull();
    // waits for the code: the sheet is still shown (an empty lazy branch alone shows no view either)
    expect(screen.getByTestId('canvas').closest('[hidden]')).toBeNull();
    await waitFor(() => expect(view()).not.toBeNull());
    expect(report).toHaveBeenCalledTimes(1);
    expect(contracts.enter).toHaveBeenCalledTimes(2);
  });
});
