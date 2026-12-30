// The screen, the clock and the row helpers of the suites where ids of a contract file repeat.
import { act, screen, within, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, expect, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import {
  createEdge,
  http,
  mount,
  newStore,
  rowButton,
  webApi,
  contractsDocOf,
} from '@/features/contracts/test-support';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { createNode } from '@/model/fixtures-graph';

export function on(store: EditorStore, edgeId = 'e1') {
  return (contractsDocOf(store).edges[edgeId] ?? []) as unknown as RawRecord[];
}

export function partsOf(raw: unknown, key: string) {
  return ((raw as RawRecord)[key] ?? []) as RawRecord[];
}

export function marks(list: readonly RawRecord[]) {
  return list.map((part) => part['mark']).join('');
}

export function parts(spec: string, extra: (mark: string) => RawRecord = () => ({})): RawRecord[] {
  return spec.split(' ').map((text) => {
    const [id, mark] = text.split(':') as [string, string];

    return { id, name: `n${mark}`, type: 'string', mark, ...extra(mark) };
  });
}

export function answers(spec: string): RawRecord[] {
  return spec.split(' ').map((text, i) => {
    const [id, mark] = text.split(':') as [string, string];

    return { id, status: 200 + i, description: `d${mark}`, mark };
  });
}

export function webStore(extra: RawRecord, more: Contract[] = []) {
  const [nodes, edges] = webApi();

  return newStore([...nodes], [...edges], { e1: [http('c1', extra), ...more] });
}

export function formStore(type: string, contract: RawRecord) {
  const [nodes] = webApi();

  return newStore([...nodes], [createEdge({ id: 'e1', type, from: 'web', to: 'api' })], {
    e1: [{ id: 'c1', ...contract } as unknown as Contract],
  });
}

export function queueStore(edges: Record<string, unknown[]>) {
  return newStore(
    [
      createNode('s1', 'service', 'Order Service'),
      createNode('q', 'queue', 'Orders Queue'),
      createNode('s2', 'service', 'Billing'),
      createNode('s3', 'service', 'Stock'),
    ],
    [
      createEdge({ id: 'e1', type: 'async', from: 's1', to: 'q' }),
      createEdge({ id: 'e2', type: 'async', from: 'q', to: 's2' }),
      createEdge({ id: 'e3', type: 'async', from: 'q', to: 's3' }),
    ],
    edges as Record<string, Contract[]>,
  );
}

interface MessageBody {
  content: string;
  extra?: RawRecord;
}

export function message(id: string, name: string, { content, extra = {} }: MessageBody): RawRecord {
  return {
    id,
    form: 'async',
    name,
    channel: 'orders',
    direction: 'forward',
    description: content,
    ...extra,
  };
}

export async function open(store: EditorStore, { edgeId = 'e1', place = 0, editing = true } = {}) {
  const user = userEvent.setup();

  mount(store, { kind: 'edge', edgeId });
  const rows = await screen.findAllByTestId('contract-row');

  await user.click(rowButton(rows[place]!));

  if (editing) {
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
  }

  return user;
}

export function cards(key: string) {
  return Array.from(
    document.querySelectorAll<HTMLElement>(`[data-parts="${key}"] > [role="group"]`),
  );
}

function block(root: ParentNode, label: string) {
  return Array.from(root.querySelectorAll<HTMLElement>('[data-block]')).find(
    (element) => element.querySelector('h4')?.textContent === label,
  )!;
}

export function lines(label: string, root: ParentNode = document) {
  return Array.from(block(root, label).querySelectorAll<HTMLElement>('tbody tr'));
}

export function box(root: HTMLElement, name: string) {
  return within(root).getAllByRole<HTMLInputElement>('textbox', { name })[0]!;
}

export function button(root: HTMLElement, name: string | RegExp) {
  return within(root).getAllByRole('button', { name })[0]!;
}

export function press(root: HTMLElement, name: string | RegExp) {
  act(() => {
    button(root, name).click(); // A press without pointer and focus, as assistive technology does it
  });
}

export function values(rows: HTMLElement[], name: string) {
  return rows.map((line) => box(line, name).value);
}

export function undo(store: EditorStore) {
  act(() => {
    store.getState().undo();
  });
}

export function undoAll(store: EditorStore): number {
  let steps = 0;

  for (; store.getState().canUndo; steps++) {
    undo(store);
  }

  return steps;
}

export function failed() {
  return screen.queryByText(/could not be applied/);
}

/** The store takes `Date.now` when it is created, so the replacement is set first; `null` means real time */
export const clock: { frozen: number | null } = { frozen: null };
export const NOON = 1_800_000_000_000;
const realNow = Date.now.bind(Date);

/** The stubs of a screen, the clock of a scenario and the rule that no scenario raises a key warning. */
export function installScreen(): void {
  let errors: { mock: { calls: unknown[][] } };

  beforeAll(() => {
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    Element.prototype.setPointerCapture = vi.fn();
    Element.prototype.releasePointerCapture = vi.fn();
  });

  beforeEach(() => {
    errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    clock.frozen = null;
    vi.spyOn(Date, 'now').mockImplementation(() => clock.frozen ?? realNow());
  });

  afterEach(() => {
    cleanup();
    const keys = errors.mock.calls.filter((call) => /same key|unique "key"/.test(String(call[0])));

    vi.restoreAllMocks();
    // No scenario may make React warn about keys
    expect(keys).toEqual([]);
  });
}
