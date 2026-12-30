import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ContractsBranchProps } from '@/common/types/features/editor/contracts-branch';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import '@/editor/core/contract-commands';
import { createEditorStore, EditorProvider } from '@/editor';
import { initI18n } from '@/i18n';
import { blankSchema } from '@/model/fixtures';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { ContractsBranch } from './contracts-branch';

// The chunk of the contracts feature never resolves: the Suspense fallback stays on screen.
vi.mock('@/features/contracts', () => new Promise(() => undefined));
vi.mock('./editor-layout', () => ({
  EditorLayout: ({ top, center }: { top: unknown; center: unknown }) => (
    <>
      {top as never}
      <div data-testid="center">{center as never}</div>
    </>
  ),
}));
vi.mock('./export-host', () => ({ ExportHost: () => null }));
vi.mock('./frame-alerts', () => ({ FrameAlerts: () => null }));
type Step = () => void;
const probe: { keys: { undo?: Step; redo?: Step }; bar: { onUndo?: Step; onRedo?: Step } } = {
  keys: {},
  bar: {},
};

vi.mock('./shortcuts', () => ({
  useEditorShortcuts: (keys: (typeof probe)['keys']) => {
    probe.keys = keys;
  },
}));
vi.mock('@/features/editor/top-bar', () => ({
  TopBar: (props: (typeof probe)['bar']) => {
    probe.bar = props;

    return null;
  },
}));
vi.mock('@/features/editor/status-bar', () => ({ StatusBar: () => null }));

beforeAll(() => initI18n('en'));
afterEach(cleanup);

describe('the contracts view while its chunk is loading (SSD-539)', () => {
  it('the frame holds an empty container with aria-busy from the first frame', () => {
    const store = createEditorStore(blankSchema({ id: 'sch_1', name: 'Orders' }));
    const props = {
      model: {
        unsavedWork: { setDraftFlusher: vi.fn() },
        isBusy: false,
        leave: vi.fn(),
        project: { manifest: { name: 'P', schemas: [] } },
      },
      session: {
        store,
        contracts: {},
        schemaId: 'sch_1',
        persistence: { subscribe: () => () => undefined, status: 'saved' },
      },
      autosave: true,
      onToggleAutosave: vi.fn(),
      selection: { kind: 'edge', edgeId: 'e1' },
      onSelectionChange: vi.fn(),
      onExit: vi.fn(),
    } as unknown as ContractsBranchProps;

    render(
      <AppContextProvider value={fakeAppContext()}>
        <EditorProvider store={store}>
          <ContractsBranch {...props} />
        </EditorProvider>
      </AppContextProvider>,
    );
    const center = screen.getByTestId('center');
    const pending = screen.getByTestId('contracts-pending');

    expect(center.contains(pending)).toBe(true);
    expect(pending.getAttribute('aria-busy')).toBe('true');
    expect(pending.textContent).toBe('');
  });
});

/** A store of one edge with one contract, the document held. */
function storeWithContract() {
  const store = createEditorStore(
    blankSchema({
      id: 'sch_1',
      name: 'Orders',
      nodes: [
        { id: 'a', type: 'service', name: 'A' },
        { id: 'b', type: 'service', name: 'B' },
      ],
      edges: [{ id: 'e1', type: 'http', from: { node: 'a' }, to: { node: 'b' }, contractCount: 1 }],
      layout: {
        nodes: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 } },
        edges: { e1: { waypoints: [] } },
      },
    }),
  );
  const token = store.getState().beginContractsLoad();

  store.getState().settleContractsLoad(token, {
    kind: 'doc',
    doc: {
      formatVersion: 1,
      schemaId: 'sch_1',
      edges: { e1: [{ id: 'c1', form: 'http', method: 'GET', path: '/x' }] },
    } as ContractsFile,
  });

  return store;
}

const contractsIn = (store: ReturnType<typeof createEditorStore>) => {
  const phase = store.getState().contracts;

  return phase.kind === 'ready' ? (phase.doc.edges['e1'] ?? []).length : null;
};

describe('the contracts view while a reversal waits for the contracts (SSD-753)', () => {
  it('keys and buttons of undo and redo are asked at the call and do nothing', () => {
    const store = storeWithContract();

    store.getState().dispatch({ type: 'removeContract', edgeId: 'e1', contractId: 'c1' });
    let held = true;
    const props = {
      model: {
        unsavedWork: { setDraftFlusher: vi.fn() },
        isBusy: false,
        leave: vi.fn(),
        project: { manifest: { name: 'P', schemas: [] } },
      },
      session: {
        store,
        contracts: {},
        schemaId: 'sch_1',
        persistence: { subscribe: () => () => undefined, status: 'saved' },
      },
      autosave: true,
      onToggleAutosave: vi.fn(),
      selection: { kind: 'edge', edgeId: 'e1' },
      onSelectionChange: vi.fn(),
      onExit: vi.fn(),
      isReversalHeld: () => held,
    } as unknown as ContractsBranchProps;

    render(
      <AppContextProvider value={fakeAppContext()}>
        <EditorProvider store={store}>
          <ContractsBranch {...props} />
        </EditorProvider>
      </AppContextProvider>,
    );
    act(() => {
      probe.keys.undo!();
      probe.bar.onUndo!();
    });
    expect(contractsIn(store)).toBe(0);
    held = false;
    act(() => probe.keys.undo!());
    expect(contractsIn(store)).toBe(1);
    held = true;
    act(() => {
      probe.keys.redo!();
      probe.bar.onRedo!();
    });
    expect(contractsIn(store)).toBe(1);
    held = false;
    act(() => probe.bar.onRedo!());
    expect(contractsIn(store)).toBe(0);
  });

  it('"Undo" of the announcement does nothing while the reversal waits, and works after', async () => {
    // the real feature, past the mock of this file, the way the app takes it
    vi.doUnmock('@/features/contracts');
    const { ContractsScreen } = await import('@/features/contracts');
    const store = storeWithContract();
    let held = true;

    render(
      <ContractsScreen
        store={store}
        selection={{ kind: 'edge', edgeId: 'e1' }}
        onSelectionChange={vi.fn()}
        onExit={vi.fn()}
        onRetry={vi.fn()}
        onStartOver={vi.fn()}
        isHistoryHeld={() => held}
        renderFrame={(parts) => (
          <>
            {parts.content}
            {parts.status}
          </>
        )}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Delete contract' }));
    expect(contractsIn(store)).toBe(0);
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(contractsIn(store)).toBe(0);
    // the action is gone with its click: a new deletion, with nothing to wait for
    held = false;
    act(() => store.getState().undo());
    fireEvent.click(screen.getByRole('button', { name: 'Delete contract' }));
    expect(contractsIn(store)).toBe(0);
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(contractsIn(store)).toBe(1);
  });
});
