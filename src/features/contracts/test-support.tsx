import { render, waitFor, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import { useState } from 'react';
import userEvent from '@testing-library/user-event';
import type { ContractsBlock, EditorStore } from '@/common/types/editor/store';
import type { ContractsFrameParts } from '@/common/types/features/contracts/contracts-screen';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractSelection } from '@/common/types/model/contracts/selection';
import type { SchemaEdge, SchemaNode } from '@/common/types/model/schema/schema';
import { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';
import { CONTRACTS_LOAD_RESULT } from '@/common/constants/editor/contracts-load-result';
import { NODE_TYPE } from '@/common/constants/model/node-type';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import { HTTP_METHOD } from '@/common/constants/model/contracts/http-method';
import type { ValueOf } from '@/common/types/shared/value-of';
import { LANGUAGE } from '@/common/constants/shared/language';
import { createEditorStore } from '@/editor';
import { initI18n } from '@/i18n';
import { emptyContractsFile } from '@/model';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { MESSAGE_DIRECTION } from '@/common/constants/model/contracts/message-direction';
import { createNode } from '@/model/fixtures-graph';
import { ContractsScreen } from './contracts-screen';

/** An edge of a fixture: `from` and `to` are the ids of the nodes. */
interface FixtureEdge {
  id: string;
  type: string;
  from: string;
  to: string;
}

export function createEdge({ id, type, from, to }: FixtureEdge): SchemaEdge {
  return { id, type, from: { node: from }, to: { node: to } };
}

export function newStore(
  nodes: SchemaNode[],
  edges: SchemaEdge[],
  contracts:
    | Record<string, Contract[]>
    | typeof CONTRACTS_PHASE.unloaded
    | typeof CONTRACTS_PHASE.loading
    | ContractsBlock,
): EditorStore {
  const store = createEditorStore({
    formatVersion: 1,
    id: 'sch_1',
    kind: 'architecture',
    name: 'Orders',
    nodes,
    edges,
    layout: { nodes: {}, edges: {} },
  });

  if (contracts === CONTRACTS_PHASE.unloaded) {
    return store;
  }

  const token = store.getState().beginContractsLoad();

  if (contracts === CONTRACTS_PHASE.loading) {
    return store;
  }

  if ('code' in contracts && typeof contracts.code === 'string') {
    store.getState().settleContractsLoad(token, {
      kind: CONTRACTS_LOAD_RESULT.blocked,
      block: contracts as ContractsBlock,
    });

    return store;
  }

  store.getState().settleContractsLoad(token, {
    kind: CONTRACTS_LOAD_RESULT.doc,
    doc: { ...emptyContractsFile('sch_1'), edges: contracts as Record<string, Contract[]> },
  });

  return store;
}

export function webApi() {
  return [
    [createNode('web', NODE_TYPE.client, 'Web App'), createNode('api', NODE_TYPE.service, 'API')],
    [createEdge({ id: 'e1', type: EDGE_TYPE.http, from: 'web', to: 'api' })],
  ] as const;
}

export function http(id: string, extra: Record<string, unknown> = {}): Contract {
  return {
    id,
    form: EDGE_TYPE.http,
    method: HTTP_METHOD.POST,
    path: '/oauth/token',
    ...extra,
  } as Contract;
}

export function frame({ trail, content, status }: ContractsFrameParts): ReactNode {
  return (
    <div>
      <nav aria-label="trail">{trail.map((crumb) => crumb.label).join(' / ')}</nav>
      <div role="status">{status}</div>
      {content}
    </div>
  );
}

export function mount(
  store: EditorStore,
  selection: ContractSelection,
  overrides: Partial<{
    onExit: () => void;
    onRetry: () => void;
    onStartOver: () => Promise<{ copy: string | null } | null>;
    schemaNameOf: (id: string) => string | undefined;
    onSelectionChange: (selection: ContractSelection) => void;
    language: ValueOf<typeof LANGUAGE>;
  }> = {},
) {
  const { language = LANGUAGE.en, ...rest } = overrides;

  initI18n(language);
  Element.prototype.scrollIntoView = vi.fn();
  const props = {
    onExit: vi.fn(),
    onRetry: vi.fn(),
    onStartOver: vi.fn(() => Promise.resolve({ copy: null })),
    onSelectionChange: vi.fn(),
    ...rest,
  };
  const view = render(
    <ContractsScreen store={store} selection={selection} renderFrame={frame} {...props} />,
  );

  return { ...view, ...props };
}

/** A row holds several buttons; this one is the row itself, its actions are siblings. */
export function rowButton(row: HTMLElement): HTMLElement {
  return row.querySelector<HTMLElement>('[data-row-key]')!;
}

/**
 * The screen focuses a row on its own, asynchronously. Waiting for that first keeps it
 * from taking the focus back after the `focus()` of a test.
 */
export async function focusRow(row: HTMLElement): Promise<void> {
  await waitFor(() => {
    if (document.activeElement?.matches('[data-row-key]') !== true) {
      throw new Error('no initial focus');
    }
  });

  rowButton(row).focus();
}

export function contractsDocOf(store: EditorStore) {
  return (store.getState().contracts as { doc: ContractsFile }).doc;
}

export function newQueueStore(e1: Contract[], e2: Contract[]) {
  return newStore(
    [
      createNode('s1', 'service', 'Order Service'),
      createNode('q', 'queue', 'Orders Queue'),
      createNode('s2', 'service', 'Billing'),
    ],
    [
      createEdge({ id: 'e1', type: EDGE_TYPE.async, from: 's1', to: 'q' }),
      createEdge({ id: 'e2', type: EDGE_TYPE.async, from: 'q', to: 's2' }),
    ],
    { e1, e2 },
  );
}

export function createOrderMessage(id: string, extra: Record<string, unknown> = {}): Contract {
  return {
    id,
    form: EDGE_TYPE.async,
    name: 'OrderCreated',
    channel: 'orders',
    direction: MESSAGE_DIRECTION.forward,
    ...extra,
  } as Contract;
}

/** A screen that keeps its own selection, so navigation inside the view really opens the other connection */
export function LiveContractsScreen({
  store,
  first,
}: {
  store: EditorStore;
  first: ContractSelection;
}) {
  const [selection, setSelection] = useState(first);

  return (
    <ContractsScreen
      store={store}
      selection={selection}
      renderFrame={frame}
      onExit={vi.fn()}
      onRetry={vi.fn()}
      onStartOver={() => Promise.resolve({ copy: null })}
      onSelectionChange={setSelection}
    />
  );
}

export async function openContractEditor(user: ReturnType<typeof userEvent.setup>) {
  const rows = await screen.findAllByTestId('contract-row');

  const [first] = rows;

  if (!first) {
    throw new Error('no contract row');
  }

  await user.click(rowButton(first));
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
}

export function createFields(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `p_${i}`,
    name: `field${i}`,
    type: 'string',
    description: `about ${i}`,
  }));
}
