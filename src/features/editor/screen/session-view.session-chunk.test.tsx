import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { EditorSession } from '../../../common/types/features/editor/editor-session';
import type { Session } from '../../../common/types/features/editor/project-session';
import { createEditorStore } from '../../../editor';
import { initI18n } from '../../../i18n';
import { blankSchema } from '../../../model/fixtures';
import { AppContextProvider } from '../../app-context';
import { fakeAppContext } from '../../app-context/test-support';
import { SessionView } from './session-view';

// The view itself comes, the chunk of the SESSION part of the contracts (`./session-contracts`) does not
// (NFR-07): the entry must fail like a failed chunk of the view does, and not leave a rejection unhandled.
const chunk = vi.hoisted(() => ({ failures: 0 }));

vi.mock('./session-contracts', () => {
  if (chunk.failures > 0) {
    chunk.failures -= 1;

    throw new Error('chunk failed');
  }

  return {};
});
vi.mock('./contracts-branch', () => ({
  ContractsBranch: () => <h1 data-testid="contracts-view">Contracts view</h1>,
}));
vi.mock('../../contracts', () => ({}));
vi.mock('../../../canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../canvas')>();

  return { ...original, Canvas: () => <div data-testid="canvas" className="react-flow" /> };
});

beforeAll(() => initI18n('en'));
afterEach(() => {
  cleanup();
  chunk.failures = 0;
});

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
  // what the lazy facade does when its chunk fails: `enter` rejects with the same error. Not a `vi.fn`: a spy
  // attaches a handler to the promise it returns, and the rejection would never be seen as unhandled.
  const entered = { count: 0 };
  const contracts = {
    entered,
    enter: () => {
      entered.count += 1;

      return chunk.failures > 0 ? Promise.reject(new Error('chunk failed')) : Promise.resolve();
    },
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
    <AppContextProvider value={fakeAppContext()}>
      <SessionView model={model} session={session} autosave onToggleAutosave={() => {}} />
    </AppContextProvider>,
  );
  act(() => store.getState().select({ nodes: [], edges: ['e'] }));

  return { contracts, report };
}

/** Rejections nobody handled, seen over the time a task needs to come round. */
async function unhandledDuring(run: () => Promise<void>): Promise<unknown[]> {
  const seen: unknown[] = [];
  const listener = (reason: unknown) => seen.push(reason);

  process.on('unhandledRejection', listener);

  try {
    await run();
    await new Promise((resolve) => setTimeout(resolve, 20));
  } finally {
    process.off('unhandledRejection', listener);
  }

  return seen;
}

describe('SessionView: the chunk of the session part of the contracts does not load', () => {
  it('stays on the schema, lets the read go, says so once, and leaves no rejection unhandled', async () => {
    chunk.failures = 1;
    const { contracts, report } = setup();
    const seen = await unhandledDuring(async () => {
      fireEvent.click(screen.getByTestId('contracts-entry'));
      await waitFor(() => expect(report).toHaveBeenCalledWith({ kind: 'viewFailed' }));
    });

    expect(seen).toEqual([]);
    expect(report).toHaveBeenCalledTimes(1);
    expect(contracts.entered.count).toBe(1);
    expect(contracts.leave).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('canvas')).toBeTruthy();
    expect(screen.queryByTestId('contracts-view')).toBeNull();
  });

  it('the sheet is whole and the entry works again once the chunk comes', async () => {
    chunk.failures = 1;
    const { contracts, report } = setup();

    fireEvent.click(screen.getByTestId('contracts-entry'));
    await waitFor(() => expect(report).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('contracts-view')).toBeNull();
    expect(screen.getByTestId('contracts-entry')).toBeTruthy();

    fireEvent.click(screen.getByTestId('contracts-entry'));
    await waitFor(() => expect(screen.getByTestId('contracts-view')).toBeTruthy());
    expect(report).toHaveBeenCalledTimes(1);
    expect(contracts.entered.count).toBe(2);
    expect(contracts.leave).toHaveBeenCalledTimes(1);
  });

  it('control: with the chunk in place the view opens and nothing is reported', async () => {
    const { contracts, report } = setup();

    fireEvent.click(screen.getByTestId('contracts-entry'));
    await waitFor(() => expect(screen.getByTestId('contracts-view')).toBeTruthy());
    expect(report).not.toHaveBeenCalled();
    expect(contracts.leave).not.toHaveBeenCalled();
  });
});
