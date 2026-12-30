// Contract labels on the real screen, store and dictionaries: the Data operation as in the file, chain buttons, the
// path arrow, side roles in the export and the number of edges. Expectations are counted by hand.
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractSelection } from '@/common/types/model/contracts/selection';
import { createEdge, newStore, rowButton, contractsDocOf } from '@/features/contracts/test-support';
import { edgesLabel } from '@/features/editor/screen/edges-label';
import en from '@/i18n/locales/contracts/en.json';
import ru from '@/i18n/locales/contracts/ru.json';
import uk from '@/i18n/locales/contracts/uk.json';
import { usageCount } from '@/model/contracts';
import type { RawRecord } from '@/common/types/shared/raw-record';
import type { Language } from '@/common/types/i18n/languages';
import { createNode } from '@/model/fixtures-graph';
import {
  WORDS,
  show,
  on,
  rowsNow,
  openEditor,
  markdown,
  queueStore,
  message,
  PUBLISH_EDGE,
  READ,
  used,
  installLabels,
} from './labels-screen';

installLabels();

function trail() {
  return screen.getByRole('navigation', { name: 'trail' }).textContent;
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
  ])('%s: "%s" and "%s"', async (language, from, to) => {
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
  ])('edge %s, form %s: B, "%s"', async (kind, form, role) => {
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
