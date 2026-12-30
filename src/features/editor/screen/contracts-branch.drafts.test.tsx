import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ContractsBranchProps } from '@/common/types/features/editor/screen/contracts-branch';
import { createEditorStore, EditorProvider } from '@/editor';
import { initI18n } from '@/i18n';
import { blankSchema } from '@/model/fixtures';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { ContractsBranch } from './contracts-branch';

const flush = vi.hoisted(() => vi.fn());

vi.mock('@/features/contracts', () => ({
  ContractsScreen: () => null,
  flushContractDrafts: flush,
}));
vi.mock('./editor-layout', () => ({ EditorLayout: () => null }));
vi.mock('./export-host', () => ({ ExportHost: () => null }));
vi.mock('./frame-alerts', () => ({ FrameAlerts: () => null }));
vi.mock('./shortcuts', () => ({ useEditorShortcuts: () => undefined }));

beforeAll(() => initI18n('en'));

afterEach(() => {
  cleanup();
  flush.mockReset();
});

function mountBranch() {
  const store = createEditorStore(blankSchema({ id: 'sch_1', name: 'Orders' }));
  const unsavedWork = { setDraftFlusher: vi.fn() };
  const props = {
    model: {
      unsavedWork,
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
  const view = render(
    <AppContextProvider value={fakeAppContext()}>
      <EditorProvider store={store}>
        <ContractsBranch {...props} />
      </EditorProvider>
    </AppContextProvider>,
  );

  return { view, setDraftFlusher: unsavedWork.setDraftFlusher };
}

describe('the draft hook of the contracts view (FR-98, SSD-587)', () => {
  it('the hook hands every request to the feature, and the view unmounting lets a hold go', async () => {
    const { view, setDraftFlusher } = mountBranch();

    await waitFor(() => expect(setDraftFlusher).toHaveBeenCalledWith(expect.any(Function)));
    const hook = setDraftFlusher.mock.calls[0]![0] as (request: string) => void;

    for (const request of ['leave', 'hold', 'release']) {
      hook(request);
      expect(flush).toHaveBeenLastCalledWith(request);
    }

    flush.mockClear();
    view.unmount();
    expect(flush).toHaveBeenCalledExactlyOnceWith('release');
    expect(setDraftFlusher).toHaveBeenLastCalledWith(null);
  });

  it('unmounted before the feature was taken: nothing to let go, and no hook is set afterwards', async () => {
    const { view, setDraftFlusher } = mountBranch();
    // A control view mounted right after: its `import()` callback runs after the first view's, so once it
    // has taken the feature the first one has been through its callback too
    const control = mountBranch();

    view.unmount();
    await waitFor(() => expect(control.setDraftFlusher).toHaveBeenCalledWith(expect.any(Function)));
    expect(flush).not.toHaveBeenCalled();
    expect(setDraftFlusher.mock.calls).toEqual([[null]]);
  });
});
