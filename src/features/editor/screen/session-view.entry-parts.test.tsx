import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EditorSession } from '@/common/types/features/editor/session/editor-session';
import type { Session } from '@/common/types/features/editor/session/project-session';
import { ignoreCall } from '@/features/editor/test-support';

// A failed part must not count as loaded, and two presses in a row are one entry. Every test takes a fresh module of
// the screen.
const fail = vi.hoisted(() => ({ part: '', times: 0 }));
const load = vi.hoisted(() => (part: string, module: object) => {
  if (fail.part === part && fail.times > 0) {
    fail.times -= 1;

    throw new Error(`chunk ${part}`);
  }

  return module;
});

vi.mock('@/canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/canvas')>();

  return { ...original, Canvas: () => <div data-testid="canvas" className="react-flow" /> };
});

afterEach(() => {
  cleanup();
  fail.part = '';
  fail.times = 0;
});

async function setup() {
  vi.resetModules();
  vi.doMock('./contracts-branch', () =>
    load('./contracts-branch', {
      ContractsBranch: ({ onExit }: { onExit(): void }) => (
        <button data-testid="contracts-view" onClick={onExit}>
          back
        </button>
      ),
    }),
  );
  vi.doMock('@/features/contracts', () => load('@/features/contracts', {}));
  vi.doMock('./session-contracts', () => load('./session-contracts', {}));
  const { createEditorStore } = await import('@/editor');
  const { initI18n } = await import('@/i18n');
  const { blankSchema } = await import('@/model/fixtures');
  const { AppContextProvider } = await import('@/features/app-context');
  const { fakeAppContext } = await import('@/features/app-context/test-support');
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
    isBusy: false,
    notice: null,
    report,
  } as unknown as EditorSession;

  render(
    <StrictMode>
      <AppContextProvider value={fakeAppContext()}>
        <SessionView model={model} session={session} isAutosaveOn onToggleAutosave={ignoreCall} />
      </AppContextProvider>
    </StrictMode>,
  );
  act(() => store.getState().select({ nodes: [], edges: ['e'] }));

  return { contracts, report };
}

function enter() {
  return fireEvent.click(screen.getByTestId('contracts-entry'));
}

function view() {
  return screen.queryByTestId('contracts-view');
}

describe('SessionView: a failed part of the code is not "loaded" (SSD-875, S-4)', () => {
  it.each(['./contracts-branch', './session-contracts', '@/features/contracts'])(
    '%s',
    async (part) => {
      fail.part = part;
      fail.times = 1;
      const { contracts, report } = await setup();

      enter();
      await waitFor(() => expect(report).toHaveBeenCalledWith({ kind: 'viewFailed' }));
      expect(contracts.leave).toHaveBeenCalledTimes(1);
      expect(view()).toBeNull();
      expect(screen.getByTestId('canvas').closest('[hidden]')).toBeNull();
      expect(fail.times).toBe(0);

      enter();
      expect(view()).toBeNull(); // Still waits for the code
      // The view waits for the code: the sheet is still shown (a lazy branch alone shows nothing either way)
      expect(screen.getByTestId('canvas').closest('[hidden]')).toBeNull();
      await waitFor(() => expect(view()).not.toBeNull());
      expect(report).toHaveBeenCalledTimes(1);
    },
  );
});

describe('SessionView: two presses in a row are one entry (SSD-875, S-5)', () => {
  it.each([false, true])('code loaded: %s', async (isLoaded) => {
    const { contracts } = await setup();

    if (isLoaded) {
      enter();
      await waitFor(() => expect(view()).not.toBeNull());
      fireEvent.click(screen.getByTestId('contracts-view'));
      contracts.enter.mockClear();
    }

    const button = screen.getByTestId('contracts-entry');

    act(() => {
      button.click();
      button.click();
    });

    await waitFor(() => expect(view()).not.toBeNull());
    expect(contracts.enter).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('contracts-view'));

    await act(async () => {
      await new Promise((done) => setTimeout(done, 50));
    });

    expect(view()).toBeNull();
    expect(screen.getByTestId('canvas').closest('[hidden]')).toBeNull();
  });
});
