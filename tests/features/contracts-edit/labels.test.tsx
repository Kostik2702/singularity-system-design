// Contract labels on the real screen, store and dictionaries, the Data export and a random check of the
// number of connections. Expectations are counted by hand.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractSelection } from '@/common/types/model/contracts/selection';
import type { SchemaEdge } from '@/common/types/model/schema/schema';
import { createContractsMarkdown } from '@/export/contracts';
import { flushContractDrafts } from '@/features/contracts/edit/draft-flush';
import {
  createEdge,
  newStore,
  rowButton,
  contractsDocOf,
  LiveContractsScreen,
} from '@/features/contracts/test-support';
import { edgesLabel } from '@/features/editor/screen/edges-label';
import { contractsMarkdownLabels } from '@/features/export/contracts-labels';
import { ensureContractsNamespace, initI18n } from '@/i18n';
import en from '@/i18n/locales/contracts/en.json';
import ru from '@/i18n/locales/contracts/ru.json';
import uk from '@/i18n/locales/contracts/uk.json';
import { usageCount } from '@/model/contracts';
import type { RawRecord } from '@/common/types/shared/raw-record';
import type { Language } from '@/common/types/i18n/languages';
import type { TestUser } from '@/features/app-context/test-support';
import { seededRandom } from '@/model/fixtures-random';
import { createNode } from '@/model/fixtures-graph';

const WORDS = { en, ru, uk };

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

function show(store: EditorStore, first: ContractSelection | string, language: Language = 'ru') {
  initI18n(language);
  const selection = typeof first === 'string' ? { kind: 'edge' as const, edgeId: first } : first;

  return render(<LiveContractsScreen store={store} first={selection} />);
}

function on(store: EditorStore, edgeId = 'e1') {
  return (contractsDocOf(store).edges[edgeId] ?? []) as unknown as RawRecord[];
}

function names(store: EditorStore) {
  return Object.values(contractsDocOf(store).edges).map((list) =>
    (list as unknown as RawRecord[]).map((contract) => contract['name']),
  );
}

function undo(store: EditorStore) {
  act(() => {
    store.getState().undo();
  });
}

function trail() {
  return screen.getByRole('navigation', { name: 'trail' }).textContent;
}

function status() {
  return screen.getByRole('status');
}

function rowsNow() {
  return screen.findAllByTestId('contract-row');
}

async function openEditor(user: TestUser, contractId: string, language: Language = 'ru') {
  const row = (await rowsNow()).find((element) =>
    rowButton(element).dataset['rowKey']!.endsWith(`/${contractId}`),
  )!;

  await user.click(rowButton(row));
  await user.click(await screen.findByRole('button', { name: WORDS[language].edit }));
}

/** The field lives in a draft until it loses focus */
function field(key: 'name' | 'channel') {
  return document.querySelector<HTMLInputElement>(`[data-commit='["${key}"]'] input`)!;
}

async function type(user: TestUser, key: 'name' | 'channel', text: string) {
  await user.clear(field(key));
  await user.type(field(key), text);
}

async function rename(user: TestUser, key: 'name' | 'channel', text: string) {
  await type(user, key, text);
  await user.tab();
}

async function markdown(store: EditorStore, language: Language = 'ru') {
  initI18n(language);
  await ensureContractsNamespace();
  const { schema } = store.getState();
  const shown = new Map(schema.nodes.map((node) => [node.id, node.name]));

  return createContractsMarkdown(contractsMarkdownLabels())
    .render(schema, contractsDocOf(store), shown)
    .map((block) => block.join('\n'))
    .join('\n\n');
}

interface EndNames {
  left?: string;
  right?: string;
}

function pair(kind: string, contracts: RawRecord[], { left = 'A', right = 'B' }: EndNames = {}) {
  return newStore(
    [createNode('a', 'service', left), createNode('b', 'service', right)],
    [createEdge({ id: 'e1', type: kind, from: 'a', to: 'b' })],
    {
      e1: contracts as unknown as Contract[],
    },
  );
}

const queueEdges = [
  createEdge({ id: 'e1', type: 'async', from: 's1', to: 'q' }),
  createEdge({ id: 'e2', type: 'async', from: 'q', to: 's2' }),
  createEdge({ id: 'e3', type: 'async', from: 'q', to: 's3' }),
  createEdge({ id: 'e4', type: 'async', from: 's1', to: 'q' }), // Parallel to e1
];

function queueStore(contracts: Record<string, RawRecord[]>, edges: SchemaEdge[] = queueEdges) {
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
function message(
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

const PUBLISH_EDGE = 'forward';
const READ = 'backward';

/** The same name with another description: they match once 2 is typed after the d */
function other(id: string, direction = READ) {
  return message(id, 'Paid', { direction, extra: { description: 'd2' } });
}

function used() {
  return screen.queryByText(/используется на/);
}

function question() {
  return screen.queryByRole('group', { name: /^Переименовать сообщение/ });
}

const MERGED_ONE = 'Сообщение совпало с сообщением на 1 связи и теперь общее с ней';

describe('the Data operation as in the file', () => {
  const OPERATIONS = ['read', 'create', 'update', 'upsert', 'delete'];

  it.each(['ru', 'uk', 'en'] as const)(
    'offers the operations as in the file: %s',
    async (language) => {
      const user = userEvent.setup();
      const store = pair('data', [{ id: 'd', form: 'data', operation: 'read', object: 'orders' }]);

      show(store, 'e1', language);
      await openEditor(user, 'd', language);
      const radios = screen.getAllByRole('radio');

      expect(radios.map((radio) => radio.textContent)).toEqual(OPERATIONS);

      for (const [i, value] of OPERATIONS.entries()) {
        expect(screen.getByRole('radio', { name: value })).toBe(radios[i]);
      }

      await user.click(screen.getByRole('radio', { name: 'upsert' }));
      expect(on(store)).toEqual([{ id: 'd', form: 'data', operation: 'upsert', object: 'orders' }]);
      await user.click(screen.getByRole('button', { name: WORDS[language].backToList }));
      expect(rowButton((await rowsNow())[0]!).textContent).toMatch(/^upsert orders/);
    },
  );

  it('an unknown operation scan', async () => {
    const user = userEvent.setup();
    const store = pair('data', [{ id: 'd', form: 'data', operation: 'scan', object: 'orders' }]);

    show(store, 'e1');
    await openEditor(user, 'd');
    const states = screen
      .getAllByRole('radio')
      .map((element) => element.getAttribute('aria-checked'));

    expect(states).toEqual(['false', 'false', 'false', 'false', 'false']);
    const object = screen.getByRole('textbox', { name: 'Объект данных' });

    await user.clear(object);
    await user.type(object, 'users');
    await user.tab();
    expect(on(store)).toEqual([{ id: 'd', form: 'data', operation: 'scan', object: 'users' }]);
    await user.click(screen.getByRole('button', { name: 'К списку' }));
    expect(rowButton((await rowsNow())[0]!).textContent).toMatch(/^scan users/);
    expect(await markdown(store)).toContain('#### scan users');
  });

  it('no language has dataOp keys', () => {
    for (const words of [ru, uk, en]) {
      expect(Object.keys(words)).not.toContain('dataOp');
      expect(Object.keys(words)).toContain('openOnEdge'); // Control: the same query does find the key
    }
  });
});

describe('chain buttons', () => {
  const chain: ContractSelection = { kind: 'chain', queueId: 'q', edges: ['e1', 'e2'] };
  const conflict = () =>
    queueStore({
      e1: [message('m1', 'Paid', { direction: PUBLISH_EDGE, extra: { description: 'one' } })],
      e2: [message('m2', 'Paid', { direction: PUBLISH_EDGE, extra: { description: 'two' } })],
    });

  it.each<[Language, string, string]>([
    ['ru', 'Открыть на связи Order Service — Orders Queue', 'Order Service → Orders Queue'],
    ['ru', 'Открыть на связи Orders Queue — Billing', 'Orders Queue → Billing'],
    ['uk', "Відкрити на зв'язку Order Service — Orders Queue", 'Order Service → Orders Queue'],
    ['uk', "Відкрити на зв'язку Orders Queue — Billing", 'Orders Queue → Billing'],
    ['en', 'Open on connection Order Service — Orders Queue', 'Order Service → Orders Queue'],
    ['en', 'Open on connection Orders Queue — Billing', 'Orders Queue → Billing'],
  ])('%s: "%s" opens that edge', async (language, name, path) => {
    const user = userEvent.setup();

    show(conflict(), chain, language);
    const note = await screen.findByTestId('contracts-chain-conflicts');

    expect(within(note).getAllByRole('button').length).toBe(2);
    await user.click(within(note).getByRole('button', { name }));
    expect(trail()).toBe(`Orders / ${path} · Async`);
    expect((await rowsNow()).length).toBe(1);
  });

  it.each<[Language, string, RegExp]>([
    ['ru', 'Контракты', /Открыть на связи/],
    ['uk', 'Контракти', /Відкрити на/],
    ['en', 'Contracts', /Open on connection/],
  ])('empty chain, %s', async (language, word, other) => {
    const user = userEvent.setup();

    show(queueStore({ e1: [message('m1', 'New')], e2: [message('m2', 'Paid')] }), chain, language);
    await screen.findByRole('button', { name: `${word} Order Service — Orders Queue` });
    expect(screen.queryByRole('button', { name: other })).toBeNull();
    await user.click(screen.getByRole('button', { name: `${word} Orders Queue — Billing` }));
    expect(trail()).toBe('Orders / Orders Queue → Billing · Async');
  });
});

describe('path arrow', () => {
  it.each([
    ['http', '→'],
    ['grpc', '→'],
    ['websocket', '↔'],
    ['async', '→'],
    ['data', '→'],
    ['generic', '→'],
    ['soap', '→'],
    ['constructor', '→'],
  ])('%s: path in the list and the detail, undo, export', async (kind, arrow) => {
    const user = userEvent.setup();
    const store = pair(kind, [{ id: 'g', form: 'generic', operation: 'op' }]);

    show(store, 'e1');
    await rowsNow();
    expect(trail()).toMatch(new RegExp(`^Orders / A ${arrow} B · `));
    await openEditor(user, 'g');
    expect(trail()).toMatch(new RegExp(`^Orders / A ${arrow} B · .* / `));
    await user.type(screen.getByLabelText('Описание поведения'), 'text');
    await user.tab();
    expect(on(store)[0]!['description']).toBe('text');
    const scope = store.getState().undoScope as unknown as { edges: string[] };

    expect(edgesLabel(store.getState().schema, scope.edges)).toBe(`A ${arrow} B`);
    expect(await markdown(store)).toContain(`### A ${arrow} B, `);
  });

  it('a WebSocket self-loop', async () => {
    const store = newStore(
      [createNode('c', 'service', 'Chat')],
      [createEdge({ id: 'e1', type: 'websocket', from: 'c', to: 'c' })],
      {
        e1: [{ id: 'w', form: 'websocket' } as unknown as Contract],
      },
    );

    show(store, 'e1');
    await rowsNow();
    expect(trail()).toBe('Orders / Chat ↔ Chat · WebSocket');
  });

  it('a chain, including through WebSocket edges', async () => {
    const both = { e1: [message('m1', 'Paid')], e2: [message('m2', 'Paid')] };

    for (const kind of ['async', 'websocket']) {
      const edges = [
        createEdge({ id: 'e1', type: kind, from: 's1', to: 'q' }),
        createEdge({ id: 'e2', type: kind, from: 'q', to: 's2' }),
      ];

      show(queueStore(both, edges), { kind: 'chain', queueId: 'q', edges: ['e1', 'e2'] });
      await rowsNow();
      expect(trail()).toBe('Orders / Order Service ⇄ Billing через Orders Queue');
      cleanup();
    }
  });
});

describe('side roles in the export', () => {
  const sides = { responsibility: { from: 'asks', to: 'keeps' } };
  const FORMS: Record<string, RawRecord> = {
    http: { id: 'c', form: 'http', method: 'GET', path: '/x', ...sides },
    grpc: { id: 'c', form: 'grpc', service: 'S', method: 'M', call: 'unary', ...sides },
    generic: { id: 'c', form: 'generic', operation: 'op', ...sides },
    websocket: {
      id: 'c',
      form: 'websocket',
      message: { name: 'm', direction: 'forward' },
      ...sides,
    },
    data: { id: 'c', form: 'data', operation: 'read', object: 'users', ...sides },
  };

  it.each<[Language, string, string]>([
    ['ru', 'инициатор', 'хранилище'],
    ['uk', 'ініціатор', 'сховище'],
    ['en', 'initiator', 'storage'],
  ])('%s: %s and %s', async (language, from, to) => {
    const text = await markdown(
      pair('data', [FORMS['data']!], { left: 'Orders', right: 'Users DB' }),
      language,
    );

    expect(text).toContain(`- Orders (${from})\n- Users DB (${to})`);
    const word = WORDS[language].export.responsibility;

    expect(text).toContain(`**${word}: Orders (${from})**`);
    expect(text).toContain(`**${word}: Users DB (${to})**`);
    expect(to).toBe(WORDS[language].role.storage); // The same word as the interface uses
  });

  it.each([
    ['http', 'http', 'поставщик'],
    ['grpc', 'grpc', 'поставщик'],
    ['generic', 'generic', 'поставщик'],
    ['websocket', 'websocket', 'принимает соединение'],
    ['data', 'http', 'поставщик'],
    ['http', 'data', 'хранилище'],
  ])('edge %s, form %s: B, %s', async (kind, form, role) => {
    const text = await markdown(pair(kind, [FORMS[form]!]));

    expect(text).toContain(`\n- B (${role})`);
    expect(text).toContain(`**Ответственность: B (${role})**`);
    expect(text.includes('хранилище')).toBe(form === 'data');
  });
});

describe('the number of edges, not of records', () => {
  const paid = (id: string, direction = PUBLISH_EDGE) => message(id, 'Paid', { direction });

  it.each<[string, Record<string, RawRecord[]>, number]>([
    ['edge 1 publishes and reads', { e1: [paid('t'), paid('b', READ)] }, 1],
    ['two edges', { e1: [paid('t')], e2: [paid('c')] }, 2],
    [
      'edge 1 in two roles, 2 and 3 read',
      { e1: [paid('t'), paid('b', READ)], e2: [paid('c')], e3: [paid('d')] },
      3,
    ],
    ['two parallel edges', { e1: [paid('t')], e4: [paid('c')] }, 2],
    ['two records with one id on edge 2', { e1: [paid('t')], e2: [paid('c'), paid('c')] }, 2],
  ])('counts edges: %s', async (_name, contracts, links) => {
    const user = userEvent.setup();
    const store = queueStore(contracts);

    show(store, 'e1');
    await openEditor(user, 't');
    expect(
      usageCount(store.getState().schema, contractsDocOf(store), { edgeId: 'e1', contractId: 't' }),
    ).toBe(links);
    const hints = screen.queryAllByText(/^Изменится на всех/).map((element) => element.textContent);

    if (links === 1) {
      expect(used()).toBeNull();
      expect(hints).toEqual([]);
    } else {
      expect(used()!.textContent).toContain(`Сообщение используется на ${links} связях этой`);
      expect(hints).toEqual(Array(2).fill(`Изменится на всех ${links} связях`));
    }
  });

  it.each<[Language, number, string]>([
    ['ru', 2, 'на 2 связях '],
    ['ru', 5, 'на 5 связях '],
    ['ru', 21, 'на 21 связи '],
    ['uk', 5, "на 5 зв'язках "],
    ['uk', 21, "на 21 зв'язку "],
    ['en', 21, 'on 21 connections '],
  ])('%s, edges %i: "%s"', async (language, links, text) => {
    const user = userEvent.setup();
    const ids = Array.from({ length: links }, (_, i) => `e${i + 1}`);
    const store = queueStore(
      Object.fromEntries(
        ids.map((id, i) => [id, i === 0 ? [paid('t'), paid('b', READ)] : [paid('c')]]),
      ),
      ids.map((id) => createEdge({ id, type: 'async', from: 's1', to: 'q' })),
    );

    show(store, 'e1', language);
    await openEditor(user, 't', language);
    expect(screen.getByTestId('contract-editor').textContent).toContain(text);
  });
});

describe('merging, deletion, rename', () => {
  it('merge with a message in two roles on one edge', async () => {
    const user = userEvent.setup();
    const store = queueStore({
      e1: [message('t', 'New')],
      e2: [
        message('p', 'Paid', { direction: PUBLISH_EDGE }),
        message('r', 'Paid', { direction: READ }),
      ],
    });
    const before = structuredClone(contractsDocOf(store));

    show(store, 'e1');
    await openEditor(user, 't');
    await rename(user, 'name', 'Paid');
    expect(question()).toBeNull();
    expect(screen.getAllByText(MERGED_ONE).length).toBe(1);
    expect(status().textContent).toContain(MERGED_ONE);
    expect(used()!.textContent).toContain('на 2 связях');
    await user.click(screen.getByRole('button', { name: 'Отменить' }));
    expect(contractsDocOf(store)).toEqual(before);
    expect(store.getState().canUndo).toBe(false);
    expect(field('name').value).toBe('New');
  });

  it('the number goes down when the last record of an edge is gone', async () => {
    const user = userEvent.setup();
    const store = queueStore({
      e1: [message('t', 'Paid')],
      e2: [
        message('p', 'Paid', { direction: PUBLISH_EDGE }),
        message('r', 'Paid', { direction: READ }),
      ],
    });
    const shown = async () => {
      cleanup();
      show(store, 'e1');
      await openEditor(user, 't');

      return used()?.textContent?.match(/на \d+ связ\S+/)?.[0] ?? null;
    };

    const removeOn2 = async () => {
      cleanup();
      show(store, 'e2');
      const row = (await rowsNow())[0]!;

      await user.click(within(row).getByRole('button', { name: /^Удалить/ }));
    };

    expect(await shown()).toBe('на 2 связях');
    await removeOn2();
    expect(on(store, 'e2').length).toBe(1);
    expect(await shown()).toBe('на 2 связях');
    await removeOn2();
    expect(on(store, 'e2')).toEqual([]);
    expect(await shown()).toBeNull();
    // Editing stays open: undo updates the number in place
    undo(store);
    expect(used()!.textContent).toContain('на 2 связях');
  });

  it.each([
    ['name', 'Settled'],
    ['channel', 'billing'],
  ] as const)('one edge, two records: %s changes in both at once', async (key, value) => {
    const user = userEvent.setup();
    const store = queueStore({
      e1: [
        message('t', 'Paid', { direction: PUBLISH_EDGE }),
        message('b', 'Paid', { direction: READ }),
      ],
    });
    const before = structuredClone(contractsDocOf(store));

    show(store, 'e1');
    await openEditor(user, 't');
    await rename(user, key, value);
    expect(question()).toBeNull();
    expect(on(store)).toEqual(
      (before.edges['e1'] as unknown as RawRecord[]).map((contract) => ({
        ...contract,
        [key]: value,
      })),
    );
    expect(screen.queryByText(/Сообщение совпало|подставлено/)).toBeNull();
    undo(store);
    expect(contractsDocOf(store)).toEqual(before);
    expect(store.getState().canUndo).toBe(false);
    expect(field(key).value).toBe((before.edges['e1']![0] as unknown as RawRecord)[key]);
  });

  it('two edges, two roles on the first: the question about two', async () => {
    const user = userEvent.setup();
    const store = queueStore({
      e1: [
        message('t', 'Paid', { direction: PUBLISH_EDGE }),
        message('b', 'Paid', { direction: READ }),
      ],
      e2: [message('c', 'Paid')],
    });
    const before = structuredClone(contractsDocOf(store));

    show(store, 'e1');
    await openEditor(user, 't');
    await rename(user, 'name', 'Settled');
    expect(question()!.textContent).toContain('Переименовать сообщение на 2 связях?');
    expect(contractsDocOf(store)).toEqual(before);
    await user.click(screen.getByRole('button', { name: 'Переименовать' }));
    expect(names(store)).toEqual([['Settled', 'Settled'], ['Settled']]);
    undo(store);
    expect(contractsDocOf(store)).toEqual(before);
    expect(store.getState().canUndo).toBe(false);
  });

  it('a merge within one edge is announced', async () => {
    const user = userEvent.setup();
    const store = queueStore({
      e1: [
        message('t', 'New', { direction: PUBLISH_EDGE }),
        message('b', 'Paid', { direction: READ }),
      ],
    });
    const before = structuredClone(contractsDocOf(store));

    show(store, 'e1');
    await openEditor(user, 't');
    await rename(user, 'name', 'Paid');
    expect(status().textContent).toContain(MERGED_ONE);
    expect(used()).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Отменить' }));
    expect(contractsDocOf(store)).toEqual(before);
  });
});

describe('other ways to a merge', () => {
  it.each<[string, Record<string, RawRecord[]>, string]>([
    [
      'on one edge',
      { e1: [message('t', 'Paid', { direction: PUBLISH_EDGE }), other('b')] },
      'на 1 связи ',
    ],
    [
      'with two roles on another edge',
      {
        e1: [message('t', 'Paid', { direction: PUBLISH_EDGE })],
        e2: [other('c'), other('r', PUBLISH_EDGE)],
      },
      'на 1 связи ',
    ],
    [
      'with two edges, two roles on one',
      {
        e1: [message('t', 'Paid', { direction: PUBLISH_EDGE })],
        e2: [other('c'), other('r', PUBLISH_EDGE)],
        e3: [other('s')],
      },
      'на 2 связях ',
    ],
  ])('editing the description %s', async (_name, contracts, text) => {
    const user = userEvent.setup();
    const store = queueStore(contracts);
    const before = structuredClone(contractsDocOf(store));

    show(store, 'e1');
    await openEditor(user, 't');
    await user.type(screen.getByLabelText('Описание поведения'), '2');
    await user.tab();
    expect(status().textContent).toContain(`Сообщение совпало с сообщением ${text}`);
    await user.click(screen.getByRole('button', { name: 'Отменить' }));
    expect(contractsDocOf(store)).toEqual(before);
  });
});

describe('nearby: draft, Ctrl+S, Enter, join with one edge holding two records', () => {
  const twins = () =>
    queueStore({
      e1: [
        message('t', 'Paid', { direction: PUBLISH_EDGE }),
        message('b', 'Paid', { direction: READ }),
      ],
    });
  const start = async (store: EditorStore) => {
    const user = userEvent.setup();
    const view = show(store, 'e1');

    await openEditor(user, 't');

    return { user, view };
  };

  const oneStep = (store: EditorStore, now: string[]) => {
    expect(names(store)).toEqual([now]);
    undo(store);
    expect(names(store)).toEqual([['Paid', 'Paid']]);
    expect(store.getState().canUndo).toBe(false);
  };

  it('Ctrl+S commits the name in both, no question', async () => {
    const store = twins();
    const { user } = await start(store);

    await type(user, 'name', 'Settled');
    expect(names(store)).toEqual([['Paid', 'Paid']]);
    await user.keyboard('{Control>}s{/Control}');
    expect(question()).toBeNull();
    oneStep(store, ['Settled', 'Settled']);
  });

  it('leaving the view without blur commits the name in both', async () => {
    const store = twins();
    const { user, view } = await start(store);

    await type(user, 'name', 'Settled');
    view.unmount();
    oneStep(store, ['Settled', 'Settled']);
  });

  it('the close-window question holds the draft with two edges; with one the name is committed', async () => {
    const store = twins();
    const { user } = await start(store);

    await type(user, 'name', 'Settled');
    act(() => flushContractDrafts('hold'));
    fireEvent.blur(field('name'));
    expect(question()).toBeNull();
    oneStep(store, ['Settled', 'Settled']);
    cleanup();
    flushContractDrafts('release');
    const two = queueStore({
      e1: [
        message('t', 'Paid', { direction: PUBLISH_EDGE }),
        message('b', 'Paid', { direction: READ }),
      ],
      e2: [message('c', 'Paid')],
    });
    const next = await start(two);

    await type(next.user, 'name', 'Settled');
    act(() => flushContractDrafts('hold'));
    fireEvent.blur(field('name'));
    expect(question()).toBeNull();
    expect(field('name').value).toBe('Settled');
    expect(names(two)).toEqual([['Paid', 'Paid'], ['Paid']]);
  });

  it('Enter with auto-repeat: one edge, one step; two, the question stays unanswered', async () => {
    const store = twins();
    const { user } = await start(store);

    await type(user, 'name', 'Settled');
    fireEvent.keyDown(field('name'), { key: 'Enter' });

    for (let i = 0; i < 4; i++) {
      fireEvent.keyDown(document.activeElement!, { key: 'Enter', repeat: true });
    }

    oneStep(store, ['Settled', 'Settled']);
    cleanup();
    const two = queueStore({
      e1: [
        message('t', 'Paid', { direction: PUBLISH_EDGE }),
        message('b', 'Paid', { direction: READ }),
      ],
      e2: [message('c', 'Paid')],
    });
    const next = await start(two);

    await type(next.user, 'name', 'Settled');
    fireEvent.keyDown(field('name'), { key: 'Enter' });
    const button = screen.getByRole('button', { name: 'Переименовать' });

    expect(document.activeElement).toBe(button);
    // `false` means the auto-repeat is cancelled and will not press the button
    expect(fireEvent.keyDown(button, { key: 'Enter', repeat: true })).toBe(false);
    expect(names(two)).toEqual([['Paid', 'Paid'], ['Paid']]);
  });

  it('an empty message joins a record of the same edge: one announcement, one step', async () => {
    const empty = message('t', 'New');

    delete empty['description'];
    const store = queueStore({ e1: [empty, message('b', 'Paid', { direction: READ })] });
    const before = structuredClone(contractsDocOf(store));
    const { user } = await start(store);

    await rename(user, 'name', 'Paid');
    expect(on(store)[0]).toEqual(message('t', 'Paid'));
    expect(status().textContent).toContain('описание подставлено');
    expect(screen.queryByText(/Сообщение совпало/)).toBeNull();
    expect(used()).toBeNull();
    undo(store);
    expect(contractsDocOf(store)).toEqual(before);
    expect(store.getState().canUndo).toBe(false);
  });

  it('the "Undo" announcement goes once the step is no longer the last', async () => {
    const store = queueStore({
      e1: [
        message('t', 'New', { direction: PUBLISH_EDGE }),
        message('b', 'Paid', { direction: READ }),
      ],
    });
    const { user } = await start(store);

    await rename(user, 'name', 'Paid');
    expect(screen.getByRole('button', { name: 'Отменить' })).toBeTruthy();
    undo(store);
    expect(screen.queryByRole('button', { name: 'Отменить' })).toBeNull();
    expect(names(store)).toEqual([['New', 'Paid']]);
  });
});

// A second count of the connections, written from the requirements and independent of the product.

const EDGES = [
  ...queueEdges,
  { ...createEdge({ id: 'e5', type: 'http', from: 's2', to: 'q' }) }, // The connection type does not matter
  { ...createEdge({ id: 'e6', type: 'async', from: 's1', to: 's2' }) }, // Not a queue connection
].map((edge) => ({ ...edge, name: `NAME-${edge.id}` }));

interface Place {
  edgeId: string;
  at: number;
  raw: RawRecord;
}

function isQueueMessage(raw: RawRecord): boolean {
  if (raw === null || typeof raw !== 'object' || raw['form'] !== 'async') {
    return false;
  }

  const hasId = typeof raw['id'] === 'string' && raw['id'] !== '';

  return hasId && ['forward', 'backward'].includes(raw['direction'] as string);
}

/** A queue message counts even when the record cannot be read in full */
function messages(edges: Record<string, unknown[]>): Place[] {
  return EDGES.filter((edge) => edge.id !== 'e6').flatMap(({ id: edgeId }) =>
    (edges[edgeId] ?? [])
      .map((raw, at) => ({ edgeId, at, raw: raw as RawRecord }))
      .filter(({ raw }) => isQueueMessage(raw)),
  );
}

function same(left: RawRecord, right: RawRecord) {
  const isSameTitle =
    left['name'] === right['name'] && (left['channel'] ?? '') === (right['channel'] ?? '');

  return (
    isSameTitle &&
    left['description'] === right['description'] &&
    JSON.stringify(left['payload']) === JSON.stringify(right['payload'])
  );
}

function groupOf(edges: Record<string, unknown[]>, me: RawRecord) {
  return messages(edges).filter((place) => same(place.raw, me));
}

function linksIn(group: readonly Place[]) {
  return new Set(group.map((place) => place.edgeId));
}

function randomFile(nextRandom: () => number): Record<string, unknown[]> {
  const pick = <Item,>(list: readonly Item[]): Item =>
    list[Math.floor(nextRandom() * list.length)]!;
  const record = (): unknown => {
    if (nextRandom() < 0.08) {
      return pick([null, 7, 'text', { form: 'async', name: 'A' }]);
    }

    const raw = message(pick(['x', 'y', 'z', 't']), pick(['A', 'A', 'B']), {
      direction: pick([PUBLISH_EDGE, READ]),
      extra: {
        description: pick(['d', 'd', 'd', 'other']),
      },
    });

    if (nextRandom() < 0.15) {
      delete raw['channel'];
    }

    // An unreadable record with its own key, which is not compared as content: a copy of the same message
    if (nextRandom() < 0.12) {
      raw['responsibility'] = 5;
    }

    if (nextRandom() < 0.08) {
      raw['payload'] = 'broken';
    }

    if (nextRandom() < 0.06) {
      raw['direction'] = 'sideways';
    }

    if (nextRandom() < 0.06) {
      raw['id'] = '';
    }

    if (nextRandom() < 0.06) {
      raw['form'] = 'soap';
    }

    return raw;
  };

  const edges = Object.fromEntries(
    EDGES.map((edge) => [edge.id, Array.from({ length: Math.floor(nextRandom() * 4) }, record)]),
  );

  edges['e1'] = [message('t', 'A', { direction: pick([PUBLISH_EDGE, READ]) }), ...edges['e1']!];

  return edges;
}

function linkedSections(text: string): number {
  const sections = text.split(/^### /m).slice(1);
  const own = sections.filter((section) => /^.*NAME-e\d/.test(section));
  const anchor = /\]\(#([^)]+)\)/.exec(
    own.find((section) => section.split('\n')[0]!.includes('NAME-e1'))!,
  )![1]!;

  expect(
    text.split(`<a id="${anchor}"></a>`).length,
    'there is not exactly one description in the queue section',
  ).toBe(2);

  return own.filter((section) => section.includes(`](#${anchor})`)).length;
}

async function openFile(seed: number) {
  const edges = randomFile(seededRandom(seed * 7919));
  const store = queueStore(edges as Record<string, RawRecord[]>, EDGES);
  const before = structuredClone(contractsDocOf(store));
  const group = groupOf(edges, edges['e1']![0] as RawRecord);

  return { store, before, group, links: linksIn(group).size, label: `seed ${seed}` };
}

type OpenedFile = Awaited<ReturnType<typeof openFile>>;

async function editFirstMessage(store: EditorStore) {
  show(store, 'e1');
  await rowsNow();
  fireEvent.click(document.querySelector('[data-row-key="e1/t"]')!);
  fireEvent.click(screen.getByRole('button', { name: 'Изменить' }));
}

/** A text without a number speaks of one connection */
function numberIn(element: Element | null) {
  return Number(/на(?: всех)? (\d+) /.exec(element?.textContent ?? '')?.[1] ?? 1);
}

function expectCounts(links: number, label: string) {
  expect(numberIn(used()), label).toBe(links);
  const hints = screen.queryAllByText(/^Изменится на всех/);

  expect(hints.map(numberIn), label).toEqual(links > 1 ? [links, links] : []);
}

function renameMessage() {
  fireEvent.change(field('name'), { target: { value: 'B' } });
  fireEvent.blur(field('name'));
}

function confirmRename({ store, before, links, label }: OpenedFile) {
  expect(numberIn(question()), label).toBe(links);
  expect(contractsDocOf(store), label).toEqual(before);
  fireEvent.click(screen.getByRole('button', { name: 'Переименовать' }));
}

function expectRenamed({ store, group, label }: OpenedFile) {
  const after = contractsDocOf(store).edges as unknown as Record<string, unknown[]>;
  const isOld = (place: Place) =>
    group.some((otherPlace) => otherPlace.edgeId === place.edgeId && otherPlace.at === place.at);
  const grown = groupOf(after, on(store)[0]!);

  expect(grown.filter(isOld).length, `${label}: the name in all records`).toBe(group.length);
  const joined = grown.filter((place) => !isOld(place));
  const others = linksIn(joined);

  others.delete('e1');
  const told = screen.queryByText(/^Сообщение совпало с сообщением/);

  if (joined.length === 0) {
    expect(told, label).toBeNull();

    return { grown, notice: 'silent' as const };
  }

  expect(numberIn(told), label).toBe(Math.max(1, others.size));

  return { grown, notice: noticeOf(others.size) };
}

function noticeOf(others: number): 'inside' | 'one' | 'more' {
  if (others === 0) {
    return 'inside';
  }

  return others === 1 ? 'one' : 'more';
}

describe('random check of the edge count', () => {
  it('2000 files: usageCount equals the second count', () => {
    const seen = new Map<number, number>();
    let repeated = 0;

    for (let seed = 1; seed <= 2000; seed++) {
      const edges = randomFile(seededRandom(seed));
      const store = queueStore(edges as Record<string, RawRecord[]>, EDGES);
      const group = groupOf(edges, edges['e1']![0] as RawRecord);
      const links = linksIn(group).size;

      expect(
        usageCount(store.getState().schema, contractsDocOf(store), {
          edgeId: 'e1',
          contractId: 't',
        }),
        `seed ${seed}`,
      ).toBe(links);
      seen.set(links, (seen.get(links) ?? 0) + 1);

      if (group.length > links) {
        repeated++;
      }
    }

    // Control: the sample met every case
    for (const count of [1, 2, 3, 4, 5]) {
      expect(seen.get(count) ?? 0, `edges ${count}`).toBeGreaterThan(5);
    }

    expect(repeated).toBeGreaterThan(500);
  });

  it('80 files: notice, hint, question and export give one number; the announcement counts records', async () => {
    const met = { silent: 0, one: 0, inside: 0, more: 0, asked: 0, twins: 0 };

    for (let seed = 1; seed <= 80; seed++) {
      const file = await openFile(seed);
      const { store, before, group, links, label } = file;

      expect(linkedSections(await markdown(store)), label).toBe(links);
      await editFirstMessage(store);
      expectCounts(links, label);

      renameMessage();

      if (links > 1) {
        met.asked++;
        confirmRename(file);
      } else {
        expect(question(), label).toBeNull();

        if (group.length > 1) {
          met.twins++;
        }
      }

      const { grown, notice } = expectRenamed(file);

      met[notice]++;
      expect(numberIn(used()), label).toBe(linksIn(grown).size);
      undo(store);
      expect(contractsDocOf(store), label).toEqual(before);
      expect(store.getState().canUndo, label).toBe(false);
      cleanup();
    }

    for (const [name, count] of Object.entries(met)) {
      expect(count, name).toBeGreaterThan(2);
    }
  }, 60_000);
});
