import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEditorStore, EditorProvider } from '../../../editor';
import { initI18n } from '../../../i18n';
import { blankSchema } from '../../../model/fixtures';
import { AppContextProvider } from '../../app-context';
import { fakeAppContext } from '../../app-context/test-support';
import { ContractsBranch, type ContractsBranchProps } from './contracts-branch';

// The chunk of the contracts feature never resolves: the Suspense fallback stays on screen.
vi.mock('../../contracts', () => new Promise(() => undefined));
vi.mock('./editor-layout', () => ({
  EditorLayout: ({ center }: { center: unknown }) => (
    <div data-testid="center">{center as never}</div>
  ),
}));
vi.mock('./export-host', () => ({ ExportHost: () => null }));
vi.mock('./frame-alerts', () => ({ FrameAlerts: () => null }));
vi.mock('./shortcuts', () => ({ useEditorShortcuts: () => undefined }));
vi.mock('../top-bar', () => ({ TopBar: () => null }));
vi.mock('../status-bar', () => ({ StatusBar: () => null }));

beforeAll(() => initI18n('en'));
afterEach(cleanup);

describe('the contracts view while its chunk is loading (SSD-539)', () => {
  it('the frame holds an empty container with aria-busy from the first frame', () => {
    const store = createEditorStore(blankSchema({ id: 'sch_1', name: 'Orders' }));
    const props = {
      model: {
        unsavedWork: { setDraftFlusher: vi.fn() },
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
