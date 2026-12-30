// The chain of two queue messages: its documents, its screen and what is read from the rows.
import { screen, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { ContractSelection } from '@/common/types/model/contracts/selection';
import { createEdge, rowButton } from '@/features/contracts/test-support';
import type { RawRecord } from '@/common/types/shared/raw-record';
import type { TestUser } from '@/features/app-context/test-support';
import { createNode } from '@/model/fixtures-graph';
import { initI18n } from '@/i18n';
import { flushContractDrafts } from '@/features/contracts/edit/draft-flush';

type Chain = Extract<ContractSelection, { kind: 'chain' }>;

export const CHAIN: Chain = { kind: 'chain', queueId: 'q', edges: ['e1', 'e2'] };
export const NODES = [
  createNode('s1', 'service', 'Orders'),
  createNode('q', 'queue', 'Q'),
  createNode('s2', 'service', 'Billing'),
];
export const EDGES = [
  createEdge({ id: 'e1', type: 'async', from: 's1', to: 'q' }),
  createEdge({ id: 'e2', type: 'async', from: 'q', to: 's2' }),
];

interface MessageBody {
  mark: string;
  extra?: RawRecord;
}

export function message(id: string, name: string, { mark, extra = {} }: MessageBody): RawRecord {
  return {
    id,
    form: 'async',
    name,
    channel: 'orders',
    direction: 'forward',
    payload: [{ id: 'p', name: `<${mark}>`, type: 'string' }],
    ...extra,
  };
}

export function createHttpContract(id: string): RawRecord {
  return { id, form: 'http', method: 'GET', path: '/a' };
}

export function on(edgeId: string): ContractSelection {
  return { kind: 'edge', edgeId };
}

export function rowsNow() {
  return screen.findAllByTestId('contract-row');
}

export async function openRow(user: TestUser, place: number) {
  return user.click(rowButton((await rowsNow())[place]!));
}

export function detail() {
  return screen.getByTestId('contract-detail');
}

export function marksIn(element: HTMLElement) {
  return element.textContent!.match(/<[^<>]+>/g) ?? [];
}

export function trail() {
  return screen.getByRole('navigation', { name: 'trail' }).textContent;
}

export function fakeStore(doc: () => ContractsFile, edges = EDGES, nodes = NODES): EditorStore {
  const schema = { nodes, edges };
  let last: { doc: ContractsFile; state: unknown } | null = null;

  return {
    getState: () => {
      if (last?.doc !== doc()) {
        last = { doc: doc(), state: { schema, contracts: { kind: 'ready', doc: doc() } } };
      }

      return last!.state;
    },
  } as unknown as EditorStore;
}

const KEY_WARNING = /same key|unique "key"/;
let errors: { mock: { calls: unknown[][] } };

export function keyWarnings() {
  return errors.mock.calls.filter((call) => KEY_WARNING.test(String(call[0])));
}

/** The stubs of a screen and the rule that no scenario raises a key warning. */
export function installChain(): void {
  beforeEach(() => {
    initI18n('en');
    Element.prototype.scrollIntoView = vi.fn();
    errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    flushContractDrafts('release');
    cleanup();
    const keys = keyWarnings();

    vi.restoreAllMocks();
    expect(keys).toEqual([]);
  });
}
