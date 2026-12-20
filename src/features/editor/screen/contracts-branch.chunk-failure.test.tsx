import { cleanup, render } from '@testing-library/react';
import { Component, type ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEditorStore, EditorProvider } from '../../../editor';
import { initI18n } from '../../../i18n';
import { blankSchema } from '../../../model/fixtures';
import { AppContextProvider } from '../../app-context';
import { fakeAppContext } from '../../app-context/test-support';
import { ContractsBranch, type ContractsBranchProps } from './contracts-branch';

// The chunk of the contracts feature fails to load: every `import()` of it rejects.
vi.mock('../../contracts', () => {
  throw new Error('chunk failed to load');
});
vi.mock('./editor-layout', () => ({ EditorLayout: () => null }));
vi.mock('./export-host', () => ({ ExportHost: () => null }));
vi.mock('./frame-alerts', () => ({ FrameAlerts: () => null }));
vi.mock('./shortcuts', () => ({ useEditorShortcuts: () => undefined }));

// The lazy screen rejects for the same reason; its error is the boundary's, not what this test is about.
class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? null : this.props.children;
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
        busy: false,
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
    // let the rejected promises settle and Node's unhandled-rejection check run
    await new Promise((resolve) => setTimeout(resolve, 20));
    view.unmount();
    process.off('unhandledRejection', unhandled);
    errors.mockRestore();
    expect(setDraftFlusher).not.toHaveBeenCalledWith(expect.any(Function));
    expect(unhandled).not.toHaveBeenCalled();
  });
});
