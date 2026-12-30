// The screen, the queue documents and the actions of the suites of contract labels.
import { act, render, screen, cleanup } from '@testing-library/react';
import { afterEach, beforeAll, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractSelection } from '@/common/types/model/contracts/selection';
import type { SchemaEdge } from '@/common/types/model/schema/schema';
import { createContractsMarkdown } from '@/export/contracts';
import {
  createEdge,
  newStore,
  rowButton,
  contractsDocOf,
  LiveContractsScreen,
} from '@/features/contracts/test-support';
import { contractsMarkdownLabels } from '@/features/export/contracts-labels';
import { ensureContractsNamespace, initI18n } from '@/i18n';
import en from '@/i18n/locales/contracts/en.json';
import ru from '@/i18n/locales/contracts/ru.json';
import uk from '@/i18n/locales/contracts/uk.json';
import type { RawRecord } from '@/common/types/shared/raw-record';
import type { Language } from '@/common/types/i18n/languages';
import type { TestUser } from '@/features/app-context/test-support';
import { createNode } from '@/model/fixtures-graph';
import { flushContractDrafts } from '@/features/contracts/edit/draft-flush';

export const WORDS = { en, ru, uk };

export function show(
  store: EditorStore,
  first: ContractSelection | string,
  language: Language = 'ru',
) {
  initI18n(language);
  const selection = typeof first === 'string' ? { kind: 'edge' as const, edgeId: first } : first;

  return render(<LiveContractsScreen store={store} first={selection} />);
}

export function on(store: EditorStore, edgeId = 'e1') {
  return (contractsDocOf(store).edges[edgeId] ?? []) as unknown as RawRecord[];
}

export function undo(store: EditorStore) {
  act(() => {
    store.getState().undo();
  });
}

export function rowsNow() {
  return screen.findAllByTestId('contract-row');
}

export async function openEditor(user: TestUser, contractId: string, language: Language = 'ru') {
  const row = (await rowsNow()).find((element) =>
    rowButton(element).dataset['rowKey']!.endsWith(`/${contractId}`),
  )!;

  await user.click(rowButton(row));
  await user.click(await screen.findByRole('button', { name: WORDS[language].edit }));
}

/** The field lives in a draft until it loses focus */
export function field(key: 'name' | 'channel') {
  return document.querySelector<HTMLInputElement>(`[data-commit='["${key}"]'] input`)!;
}

export async function markdown(store: EditorStore, language: Language = 'ru') {
  initI18n(language);
  await ensureContractsNamespace();
  const { schema } = store.getState();
  const shown = new Map(schema.nodes.map((node) => [node.id, node.name]));

  return createContractsMarkdown(contractsMarkdownLabels())
    .render(schema, contractsDocOf(store), shown)
    .map((block) => block.join('\n'))
    .join('\n\n');
}

export const queueEdges = [
  createEdge({ id: 'e1', type: 'async', from: 's1', to: 'q' }),
  createEdge({ id: 'e2', type: 'async', from: 'q', to: 's2' }),
  createEdge({ id: 'e3', type: 'async', from: 'q', to: 's3' }),
  createEdge({ id: 'e4', type: 'async', from: 's1', to: 'q' }), // Parallel to e1
];

export function queueStore(
  contracts: Record<string, RawRecord[]>,
  edges: SchemaEdge[] = queueEdges,
) {
  return newStore(
    [
      createNode('s1', 'service', 'Order Service'),
      createNode('q', 'queue', 'Orders Queue'),
      createNode('s2', 'service', 'Billing'),
      createNode('s3', 'service', 'Stock'),
    ],
    edges,
    contracts as unknown as Record<string, Contract[]>,
  );
}

interface MessageBody {
  direction?: string;
  extra?: RawRecord;
}

/** On a connection that ends at the queue forward publishes; on one that starts there forward reads */
export function message(
  id: string,
  name: string,
  { direction = 'forward', extra = {} }: MessageBody = {},
): RawRecord {
  return {
    id,
    form: 'async',
    name,
    channel: 'orders',
    direction,
    description: 'd',
    ...extra,
  };
}

export const PUBLISH_EDGE = 'forward';
export const READ = 'backward';

export function used() {
  return screen.queryByText(/используется на/);
}

export function question() {
  return screen.queryByRole('group', { name: /^Переименовать сообщение/ });
}

/** The stubs of a screen; the drafts are flushed and the screen is removed after every scenario. */
export function installLabels(): void {
  beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    Element.prototype.setPointerCapture = vi.fn();
    Element.prototype.releasePointerCapture = vi.fn();
  });

  afterEach(() => {
    flushContractDrafts('release');
    cleanup();
  });
}
