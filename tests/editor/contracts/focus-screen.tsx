// The parts that need a browser are in tests/e2e/contracts/focus-after-action.spec.ts.
import { render, screen, waitFor, within, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { expect, vi, afterEach, beforeEach } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { ContractsBranchProps } from '@/common/types/features/editor/screen/contracts-branch';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { ContractSelection } from '@/common/types/model/contracts/selection';
import { EditorProvider } from '@/editor';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext, buttonByName } from '@/features/app-context/test-support';
import { createEdge, http, newStore, rowButton } from '@/features/contracts/test-support';
import { ContractsBranch } from '@/features/editor/screen/contracts-branch';
import { initI18n } from '@/i18n';
import type { RawRecord } from '@/common/types/shared/raw-record';
import type { TestUser } from '@/features/app-context/test-support';
import { createNode } from '@/model/fixtures-graph';

export const E1: ContractSelection = { kind: 'edge', edgeId: 'e1' };

export interface Host {
  user: TestUser;
  model: { isBusy: boolean };
  hold: { isOn: boolean };
  redraw(): void;
}

/** `isBusy` and the hold change in place, without a render until `redraw` is called */
export async function open(
  store: EditorStore,
  {
    selection = E1,
    language = 'en',
    isStrict = false,
  }: { selection?: ContractSelection; language?: 'en' | 'ru'; isStrict?: boolean } = {},
): Promise<Host> {
  initI18n(language);
  const model = {
    unsavedWork: { setDraftFlusher: vi.fn() },
    isBusy: false,
    leave: vi.fn(),
    project: { manifest: { name: 'P', schemas: [] } },
  };
  const hold = { isOn: false };
  const make = () => {
    const props = {
      model,
      session: {
        store,
        contracts: {},
        schemaId: 'sch_1',
        persistence: { subscribe: () => () => undefined, status: 'saved', save: vi.fn() },
      },
      isAutosaveOn: true,
      onToggleAutosave: vi.fn(),
      selection,
      onSelectionChange: vi.fn(),
      onExit: vi.fn(),
      isReversalHeld: () => hold.isOn,
    } as unknown as ContractsBranchProps;
    const tree = (
      <AppContextProvider value={fakeAppContext()}>
        <EditorProvider store={store}>
          <ContractsBranch {...props} />
        </EditorProvider>
      </AppContextProvider>
    );

    return isStrict ? <StrictMode>{tree}</StrictMode> : tree;
  };

  const view = render(make());

  await screen.findByTestId('contracts-view');
  await waitFor(() => expect(line().textContent).not.toBe(''));

  return { user: userEvent.setup(), model, hold, redraw: () => view.rerender(make()) };
}

export function web(records: unknown[]) {
  return newStore(
    [createNode('a', 'client', 'Web App'), createNode('b', 'service', 'API')],
    [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
    { e1: records as Contract[] },
  );
}

/** The id is the title itself */
export function titled(...titles: string[]) {
  return web(
    titles.map((title, i) => http(title, { title, path: `/p${i}`, description: `d${title}` })),
  );
}

export function records(store: EditorStore, edgeId = 'e1'): RawRecord[] {
  const phase = store.getState().contracts;

  if (phase.kind !== 'ready') {
    throw new Error(`phase ${phase.kind}`);
  }

  return ((phase.doc as ContractsFile).edges[edgeId] ?? []) as unknown as RawRecord[];
}

export function ids(store: EditorStore) {
  return records(store).map((contract) => contract['id']);
}

export function line() {
  return screen.getByTestId('frame-status');
}

export function undoSaid() {
  return within(line()).queryByRole('button', { name: 'Undo' });
}

export function rows() {
  return screen.queryAllByTestId('contract-row');
}

function titleOf(element: Element) {
  return element.getAttribute('aria-label')!.split(',')[0]!;
}

export function shown() {
  return rows().map((row) => titleOf(rowButton(row)));
}

export function target(title: string) {
  const found = rows().find((row) => titleOf(rowButton(row)) === title);

  if (found === undefined) {
    throw new Error(`no row ${title} in ${shown().join('|')}`);
  }

  return rowButton(found);
}

export function inRow(title: string, name: string) {
  return within(target(title).closest('li')!).getByRole('button', { name });
}

export function focused(): string {
  const element = document.activeElement as HTMLElement;

  if (element === document.body) {
    return 'BODY';
  }

  if (element.matches('[data-row-key]')) {
    return `row ${titleOf(element)}`;
  }

  if (element.matches('input, textarea')) {
    const label =
      element.getAttribute('aria-label') ?? (element as HTMLInputElement).labels![0]!.textContent;

    return `field ${label} = ${(element as HTMLInputElement).value}`;
  }

  return `${element.tagName} ${element.getAttribute('aria-label') ?? element.textContent}`;
}

interface ContractTarget {
  id: string;
  edgeId?: string;
}

export function rename(store: EditorStore, { id, edgeId = 'e1' }: ContractTarget, value: string) {
  return store
    .getState()
    .dispatch({ type: 'setContractValue', edgeId, contractId: id, path: ['title'], value });
}

export function sheetStep(store: EditorStore) {
  return store.getState().dispatch({ type: 'updateNode', id: 'a', patch: { name: 'Moved' } });
}

export function removeInList(user: TestUser, title: string) {
  return user.click(inRow(title, 'Delete contract'));
}

export async function edit(user: TestUser, title: string) {
  await user.click(target(title));
  await user.click(buttonByName('Edit'));
}

export function message(id: string, name: string, extra: RawRecord = {}) {
  return {
    id,
    form: 'async',
    name,
    channel: 'orders',
    direction: 'forward',
    ...extra,
  };
}

export function queue(e1: unknown[], e2: unknown[]) {
  return newStore(
    [
      createNode('s1', 'service', 'Shop'),
      createNode('q', 'queue', 'Orders'),
      createNode('s2', 'service', 'Billing'),
    ],
    [
      createEdge({ id: 'e1', type: 'async', from: 's1', to: 'q' }),
      createEdge({ id: 'e2', type: 'async', from: 'q', to: 's2' }),
    ],
    { e1: e1 as Contract[], e2: e2 as Contract[] },
  );
}

export async function merge(store: EditorStore, user: TestUser) {
  await edit(user, 'Old @ orders');
  await user.clear(screen.getByLabelText('Message name'));
  await user.type(screen.getByLabelText('Message name'), 'Paid');
  await user.tab();
  expect(records(store)[0]!['name']).toBe('Paid');
  expect(line().textContent).toMatch(/^The message matched .*Undo$/);
}

/** The stubs of a screen and the rule that no scenario raises a React warning. */
export function watchScreenErrors(): void {
  let errors: { mock: { calls: unknown[][] } };

  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    Element.prototype.setPointerCapture = vi.fn();
    Element.prototype.releasePointerCapture = vi.fn();
    errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    // No scenario may raise a React warning, flushSync and repeated keys included
    const said = errors.mock.calls.map((call) => String(call[0]));

    vi.restoreAllMocks();
    expect(said).toEqual([]);
  });
}
