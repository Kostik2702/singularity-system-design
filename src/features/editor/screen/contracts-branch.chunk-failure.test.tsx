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

// The chunk of the contracts feature fails to load: every `import()` of it rejects.
const attempts = vi.hoisted(() => ({ count: 0 }));

vi.mock('@/features/contracts', () => {
  attempts.count += 1;

  throw new Error('chunk failed to load');
});

vi.mock('./editor-layout', () => ({ EditorLayout: () => null }));
vi.mock('./export-host', () => ({ ExportHost: () => null }));
vi.mock('./frame-alerts', () => ({ FrameAlerts: () => null }));
vi.mock('./shortcuts', () => ({ useEditorShortcuts: () => undefined }));

// The lazy screen rejects for the same reason; its error is the boundary's, not what this test is about.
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

describe('the draft hook of the contracts view when the chunk fails (SSD-570)', () => {
  it('no flusher is registered and the rejection does not escape as unhandled', async () => {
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

    // Wait for the event: the factory of the chunk ran and threw (the failure is then cached for every `import()`)
    await vi.waitFor(() => expect(attempts.count).toBeGreaterThanOrEqual(1));
    // `setImmediate` runs after the microtasks drain and Node has processed the rejections of this turn,
    // so an `unhandledRejection` of the failed `import()` has been emitted by now
    await new Promise<void>((resolve) => setImmediate(resolve));
    view.unmount();
    process.off('unhandledRejection', unhandled);
    errors.mockRestore();
    expect(setDraftFlusher).not.toHaveBeenCalledWith(expect.any(Function));
    expect(unhandled).not.toHaveBeenCalled();
  });
});
