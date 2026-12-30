import { cleanup, render } from '@testing-library/react';
import { Component, type ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ContractsBranchProps } from '@/common/types/features/editor/screen/contracts-branch';
import { createEditorStore, EditorProvider } from '@/editor';
import { initI18n } from '@/i18n';
import { blankSchema } from '@/model/fixtures';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { ContractsBranch } from './contracts-branch';

// The chunk of the contracts feature loads: the view registers the flusher of the drafts.
vi.mock('@/features/contracts', () => ({
  ContractsScreen: () => null,
  flushContractDrafts: vi.fn(),
}));
vi.mock('./editor-layout', () => ({ EditorLayout: () => null }));
vi.mock('./export-host', () => ({ ExportHost: () => null }));
vi.mock('./frame-alerts', () => ({ FrameAlerts: () => null }));
vi.mock('./shortcuts', () => ({ useEditorShortcuts: () => undefined }));

// A guard for the lazy screen, which is not what this test is about.
class Boundary extends Component<{ children: ReactNode }, { hasFailed: boolean }> {
  override state = { hasFailed: false };
  static getDerivedStateFromError() {
    return { hasFailed: true };
  }
  override render() {
    return this.state.hasFailed ? null : this.props.children;
  }
}

beforeAll(() => initI18n('en'));
afterEach(cleanup);

describe('the draft hook of the contracts view when the chunk loads (SSD-570)', () => {
  it('the flusher is registered when the chunk loads, and dropped on unmount', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const unhandled = vi.fn();

    process.on('unhandledRejection', unhandled);
    const store = createEditorStore(blankSchema({ id: 'sch_1', name: 'Orders' }));
    const setDraftFlusher = vi.fn();
    const props = {
      model: {
        unsavedWork: { setDraftFlusher },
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
          <Boundary>
            <ContractsBranch {...props} />
          </Boundary>
        </EditorProvider>
      </AppContextProvider>,
    );

    // Wait for the event: the flusher is registered once the chunk has loaded
    await vi.waitFor(() => expect(setDraftFlusher).toHaveBeenCalledWith(expect.any(Function)));
    await new Promise<void>((resolve) => setImmediate(resolve));
    view.unmount();
    process.off('unhandledRejection', unhandled);
    errors.mockRestore();
    expect(setDraftFlusher).toHaveBeenLastCalledWith(null);
    expect(unhandled).not.toHaveBeenCalled();
  });
});
