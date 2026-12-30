import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ContractsFrameParts } from '@/common/types/features/contracts/contracts-screen';
import type { ContractsBranchProps } from '@/common/types/features/editor/screen/contracts-branch';
import { createEditorStore, EditorProvider } from '@/editor';
import { initI18n } from '@/i18n';
import { blankSchema } from '@/model/fixtures';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { ContractsBranch } from './contracts-branch';

let level: ContractsFrameParts['level'] = 'list';
let trailLength = 0;

vi.mock('@/features/contracts', () => ({
  ContractsScreen: ({ renderFrame }: { renderFrame: (parts: ContractsFrameParts) => ReactNode }) =>
    renderFrame({
      level,
      trail: Array.from({ length: trailLength }, () => ({ label: 'x' })),
      content: null,
    }),
  flushContractDrafts: vi.fn(),
}));
vi.mock('./editor-layout', () => ({
  EditorLayout: ({ bottom }: { bottom: ReactNode }) => <div>{bottom}</div>,
}));
vi.mock('./export-host', () => ({ ExportHost: () => null }));
vi.mock('./frame-alerts', () => ({ FrameAlerts: () => null }));
vi.mock('./shortcuts', () => ({ useEditorShortcuts: () => undefined }));

beforeAll(() => initI18n('en'));
afterEach(cleanup);

async function hintFor(next: ContractsFrameParts['level'], trail: number): Promise<string> {
  level = next;
  trailLength = trail;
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
  const element = await screen.findByTestId('esc-hint');
  const text = element.textContent ?? '';

  cleanup();

  return text;
}

describe('the Esc hint of the status bar follows the level of the view (SSD-537)', () => {
  it('list: back to schema', async () => {
    expect(await hintFor('list', 2)).toBe('Esc — back to schema');
  });

  it('detail: back to list', async () => {
    expect(await hintFor('detail', 3)).toBe('Esc — back to list');
  });

  it('the trail length does not decide: a short trail at detail and a long one at list', async () => {
    expect(await hintFor('detail', 1)).toBe('Esc — back to list');
    expect(await hintFor('list', 3)).toBe('Esc — back to schema');
  });
});
