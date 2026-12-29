// SSD-476 CT-T4: ContractsScreen with a real store (and a real session where the phase comes from storage).
// Texts, buttons and focus are typed from ux.md §2.5 / §5 and FR-119/FR-121 by hand (ru).
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '../../../src/common/types/editor/store';
import type { ContractsFrameParts } from '../../../src/common/types/features/contracts/contracts-screen';
import type { Contract } from '../../../src/common/types/model/contracts/contract';
import type { ContractSelection } from '../../../src/common/types/model/contracts/selection';
import type { SchemaEdge, SchemaNode } from '../../../src/common/types/model/schema/schema';
import { createEditorStore } from '../../../src/editor';
import { ContractsScreen } from '../../../src/features/contracts';
import { ensureContractsNamespace, initI18n } from '../../../src/i18n';
import { docOf, http, world, type World } from '../../editor/session-contracts/support';

beforeAll(async () => {
  initI18n('ru');
  await ensureContractsNamespace();
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const frame = ({ trail, content, status }: ContractsFrameParts) => (
  <div>
    <nav aria-label="trail">{trail.map((t) => t.label).join(' / ')}</nav>
    <div role="status">{status}</div>
    {content}
  </div>
);

const E1: ContractSelection = { kind: 'edge', edgeId: 'e1' };

/** The screen over the store of the open session; the panel actions go to Session.contracts (as the frame does). */
function mountSession(w: World, selection: ContractSelection = E1) {
  const onExit = vi.fn();
  const onSelectionChange = vi.fn();
  const names = new Map(w.project.manifest.schemas.map((s) => [s.id, s.name]));

  render(
    <ContractsScreen
      store={w.open().store}
      selection={selection}
      onSelectionChange={onSelectionChange}
      onExit={onExit}
      onRetry={() => void w.open().contracts.retry()}
      onStartOver={() => w.open().contracts.startOver()}
      schemaNameOf={(id) => names.get(id)}
      renderFrame={frame}
    />,
  );

  return { onExit, onSelectionChange };
}

function mountStore(store: EditorStore, selection: ContractSelection = E1) {
  const onSelectionChange = vi.fn();

  render(
    <ContractsScreen
      store={store}
      selection={selection}
      onSelectionChange={onSelectionChange}
      onExit={vi.fn()}
      onRetry={vi.fn()}
      onStartOver={vi.fn(() => Promise.resolve(null))}
      renderFrame={frame}
    />,
  );

  return { onSelectionChange };
}

function readyStore(
  nodes: SchemaNode[],
  edges: SchemaEdge[],
  contracts: Record<string, Contract[]>,
) {
  const store = createEditorStore({
    formatVersion: 1,
    id: 'sch_r',
    kind: 'architecture',
    name: 'Заказы',
    nodes,
    edges,
    layout: { nodes: {}, edges: {} },
  });
  const token = store.getState().beginContractsLoad();

  store.getState().settleContractsLoad(token, {
    kind: 'doc',
    doc: { formatVersion: 1, schemaId: 'sch_r', edges: contracts },
  } as never);

  return store;
}

const n = (id: string, type: string, name: string): SchemaNode => ({ id, type, name });
const e = (id: string, type: string, from: string, to: string): SchemaEdge => ({
  id,
  type,
  from: { node: from },
  to: { node: to },
});

/** The panel of the block: the nearest ancestor of the heading that holds the text and the buttons. */
const panelOf = (heading: HTMLElement): HTMLElement => {
  let el: HTMLElement | null = heading;

  while (
    el &&
    !(el.querySelector('[data-testid="contracts-block-text"]') && el.querySelector('button'))
  ) {
    el = el.parentElement;
  }

  return el!;
};

/**
 * The row's own target button (`[data-row-key]`). Since CT-11 a list row also holds its action buttons
 * (duplicate, delete, move: ux.md §2.1, §1.4), so the row is no longer a single button; the target is still
 * exactly one per row and is a real button.
 */
const rowTarget = (row: HTMLElement): HTMLElement => {
  const targets = row.querySelectorAll<HTMLElement>('[data-row-key]');

  expect(targets).toHaveLength(1);
  const target = targets[0]!;

  expect(within(row).getAllByRole('button')).toContain(target);

  return target;
};

const buttonNames = (root: HTMLElement) =>
  within(root)
    .queryAllByRole('button')
    .map((b) => b.getAttribute('aria-label') ?? b.textContent?.trim() ?? '');

const UNCHANGED = 'Схема работает как прежде; файл контрактов не изменён.';
const CORRUPT = '{ not json';

interface BlockCase {
  row: string;
  arrange: () => Promise<World>;
  title: string;
  text: (w: World) => string[];
  buttons: string[];
}

const CASES: Record<string, BlockCase> = {
  missing: {
    row: 'С-07',
    arrange: () => world({ c: null, index: { e1: 4, e2: 1 } }),
    title: 'Файл контрактов не найден',
    text: (w) => [
      `По схеме у связей 5 контрактов, а файла`,
      w.cRel,
      'Его могли переместить, удалить или ещё не скачать (синхронизация, git).',
    ],
    buttons: ['Повторить', 'Начать заново', 'К схеме'],
  },
  corrupt: {
    row: 'С-08',
    arrange: () => world({ c: CORRUPT }),
    title: 'Файл контрактов повреждён',
    text: (w) => [w.cRel, 'Исправьте файл или верните его из git и нажмите «Повторить».'],
    buttons: ['Повторить', 'Начать заново', 'К схеме'],
  },
  foreign: {
    row: 'С-13',
    arrange: () => world({ beta: true, c: ({ beta }) => docOf(beta) }),
    title: 'Файл контрактов принадлежит другой схеме',
    text: (w) => [w.cRel, 'записан для схемы «Beta». Похоже, файлы схем переставили вручную.'],
    buttons: ['Начать заново', 'К схеме'],
  },
  newer_version: {
    row: 'С-09',
    arrange: () =>
      world({ c: ({ alpha }) => JSON.stringify({ formatVersion: 2, schemaId: alpha, edges: {} }) }),
    title: 'Контракты записаны более новой версией приложения',
    text: (w) => [
      'Обновите приложение, чтобы открыть контракты этой схемы.',
      w.cRel,
      'не изменится; схему можно править как обычно.',
    ],
    buttons: ['К схеме'],
  },
  io: {
    row: 'С-17',
    arrange: async () => {
      const w = await world();

      w.storage.failOn('readText', (p) => p === w.cPath, Infinity);

      return w;
    },
    title: 'Не удалось прочитать контракты',
    text: (w) => ['Проверьте, что файл на месте и доступен для чтения:', w.cRel],
    buttons: ['Повторить', 'К схеме'],
  },
  conflict: {
    row: 'С-20',
    arrange: () => world({ conflict: true }),
    title: 'Путь файла контрактов занят другой схемой',
    text: (w) => [
      `Контракты этой схемы должны лежать в`,
      w.cRel,
      'но это файл схемы «Beta». Переименуйте файл одной из схем вручную',
    ],
    buttons: ['К схеме'],
  },
};

describe('blocked panels of the six reasons (ux.md §2.5) through a real session', () => {
  it.each(Object.entries(CASES))(
    '%s: title, text with the path, buttons, focus on the title',
    async (code, c) => {
      const w = await c.arrange();

      mountSession(w);
      await act(async () => {
        await w.open().contracts.enter();
      });
      const heading = await screen.findByRole('heading', { level: 2, name: c.title });

      expect(heading.getAttribute('tabindex')).toBe('-1');
      await waitFor(() => expect(document.activeElement).toBe(heading));
      const panel = panelOf(heading);
      const text = (panel.textContent ?? '').replace(/\s+/g, ' ');

      for (const part of c.text(w)) {
        expect(text).toContain(part);
      }

      expect(text.includes(UNCHANGED)).toBe(code !== 'newer_version');
      expect(buttonNames(panel).sort()).toEqual([...c.buttons].sort());
      expect(screen.queryByRole('alert')).toBeNull();
      // the row of 3.2.6 is in the name of the case table
      expect(c.row).toMatch(/^С-\d\d$/);
    },
  );

  it('С-17 retry with the same reason: the panel stays, focus on «Повторить», status says it is still not read', async () => {
    const w = await CASES['io']!.arrange();
    const user = userEvent.setup();

    mountSession(w);
    await act(async () => {
      await w.open().contracts.enter();
    });
    await user.click(await screen.findByRole('button', { name: 'Повторить' }));
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toContain(
        'Файл контрактов по-прежнему не прочитан',
      ),
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Повторить' })),
    );
    expect(
      screen.getByRole('heading', { level: 2, name: 'Не удалось прочитать контракты' }),
    ).toBeTruthy();
  });

  it('С-17 retry that reads: the list with focus on the first row (FR-119)', async () => {
    const w = await CASES['io']!.arrange();
    const user = userEvent.setup();

    mountSession(w);
    await act(async () => {
      await w.open().contracts.enter();
    });
    w.storage.clearFailures();
    await user.click(await screen.findByRole('button', { name: 'Повторить' }));
    const list = await screen.findByRole('list');
    const rows = within(list).getAllByRole('listitem');

    expect(rows).toHaveLength(1);
    await waitFor(() => expect(document.activeElement).toBe(rowTarget(rows[0]!)));
  });

  it('С-08 start over through the session: confirm, copy on disk, empty C, status names the copy', async () => {
    const w = await CASES['corrupt']!.arrange();
    const user = userEvent.setup();

    mountSession(w);
    await act(async () => {
      await w.open().contracts.enter();
    });
    await user.click(await screen.findByRole('button', { name: 'Начать заново' }));
    const dialog = await screen.findByRole('dialog');

    await waitFor(() =>
      expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Отмена' })),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Начать заново' }));
    await waitFor(() => expect(w.phase().kind).toBe('ready'));
    const copies = (await w.names()).filter((x) => x.endsWith('.bak.json'));

    expect(copies).toHaveLength(1);
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toContain('Контракты начаты заново'),
    );
    expect(JSON.parse(await w.onDisk())['edges']).toEqual({});
  });
});

describe('loading (ux.md §2.5): placeholder only after 150 ms, aria-busy, then the list', () => {
  it('С-06 / С-22 loading: 149 ms nothing, 151 ms the line; aria-busy until ready; one announcement', async () => {
    const w = await world();
    const held = w.storage.hold('readText', (p) => p === w.cPath);

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    mountSession(w);
    // the screen draws after its namespace promise; one microtask round, no timer
    await act(async () => {});
    let entering!: Promise<void>;

    act(() => {
      entering = w.open().contracts.enter();
    });
    const busy = () => document.querySelector('[aria-busy="true"]');

    expect(busy()).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(149);
    });
    expect(screen.queryByText('Загружаем контракты схемы…')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(2);
    });
    expect(screen.getByText('Загружаем контракты схемы…')).toBeTruthy();
    vi.useRealTimers();
    await act(async () => {
      await held.reached;
      held.release();
      await entering;
    });
    await screen.findByRole('list');
    expect(busy()).toBeNull();
    expect(screen.queryByText('Загружаем контракты схемы…')).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toContain('Открыт список: 1 контракт'),
    );
    expect(screen.getAllByTestId('contracts-announcement')).toHaveLength(1);
  });
});

const TWO_SIDES = [n('a', 'service', 'Клиент'), n('b', 'service', 'Сервер')];
const FORMS: { form: string; contract: Contract; parts: string[] }[] = [
  {
    form: 'http',
    contract: {
      id: 'c',
      form: 'http',
      title: 'Выдача токена',
      method: 'POST',
      path: '/oauth/token',
      responses: [
        { id: 'r1', status: 200 },
        { id: 'r2', status: 400 },
        { id: 'r3', status: 401 },
      ],
    } as Contract,
    parts: ['Выдача токена, POST /oauth/token, 200, 400, 401, ответы 200, ошибки 400, 401'],
  },
  {
    form: 'grpc',
    contract: {
      id: 'c',
      form: 'grpc',
      service: 'Auth',
      method: 'Login',
      call: 'unary',
    } as Contract,
    parts: ['Auth', 'Login'],
  },
  {
    form: 'websocket',
    contract: {
      id: 'c',
      form: 'websocket',
      message: { name: 'subscribe', direction: 'forward' },
    } as Contract,
    parts: ['subscribe'],
  },
  {
    form: 'async',
    contract: {
      id: 'c',
      form: 'async',
      name: 'OrderCreated',
      channel: 'orders',
      direction: 'forward',
    } as Contract,
    parts: ['OrderCreated'],
  },
  {
    form: 'data',
    contract: { id: 'c', form: 'data', operation: 'read', object: 'orders' } as Contract,
    parts: ['orders'],
  },
  {
    form: 'generic',
    contract: { id: 'c', form: 'generic', operation: 'Sync' } as Contract,
    parts: ['Sync'],
  },
];

describe('rows of the six forms, detail, chain (FR-119, FR-121)', () => {
  it.each(FORMS)(
    '$form: a list with one row whose accessible name carries the signature',
    async ({ form, contract, parts }) => {
      const store = readyStore(TWO_SIDES, [e('e1', form, 'a', 'b')], { e1: [contract] });

      mountStore(store);
      const list = await screen.findByRole('list');
      const rows = within(list).getAllByRole('listitem');

      expect(rows).toHaveLength(1);
      const button = rowTarget(rows[0]!);
      const name = button.getAttribute('aria-label') ?? '';

      for (const part of parts) {
        expect(name).toContain(part);
      }

      await waitFor(() => expect(document.activeElement).toBe(button));
    },
  );

  it('FR-121: the http row name is the visible text in a row (title, signature, status tags), then the full responses and errors (typed by hand)', async () => {
    const store = readyStore(TWO_SIDES, [e('e1', 'http', 'a', 'b')], { e1: [FORMS[0]!.contract] });

    mountStore(store);
    const row = await screen.findByRole('button', {
      name: /^Выдача токена, POST \/oauth\/token, 200, 400, 401, ответы 200, ошибки 400, 401$/,
    });

    expect(row).toBeTruthy();
    // control: the same query with another status finds nothing
    expect(
      screen.queryByRole('button', {
        name: /^Выдача токена, POST \/oauth\/token, 200, 400, 401, ответы 201/,
      }),
    ).toBeNull();
  });

  it('FR-121: more than six status tags - the name carries the visible «+N» after the shown tags, then the full lists', async () => {
    const statuses = [200, 201, 202, 203, 204, 205, 400, 401];
    const store = readyStore(TWO_SIDES, [e('e1', 'http', 'a', 'b')], {
      e1: [
        {
          ...FORMS[0]!.contract,
          responses: statuses.map((status, i) => ({ id: `r${i}`, status })),
        } as Contract,
      ],
    });

    mountStore(store);
    await screen.findByRole('button', {
      name: /^Выдача токена, POST \/oauth\/token, 200, 201, 202, 203, 204, 205, \+2, ответы 200, 201, 202, 203, 204, 205, ошибки 400, 401$/,
    });
    // control: without «+2» (the old shape) the same query finds nothing
    expect(
      screen.queryByRole('button', {
        name: /^Выдача токена, POST \/oauth\/token, 200, 201, 202, 203, 204, 205, ответы/,
      }),
    ).toBeNull();
  });

  it('FR-119 / FR-121: a row opens the detail with focus on its heading; Esc goes back with focus on the row', async () => {
    const user = userEvent.setup();
    const store = readyStore(TWO_SIDES, [e('e1', 'http', 'a', 'b')], {
      e1: [FORMS[0]!.contract, { ...http('c2'), title: 'Обновление токена' } as Contract],
    });

    mountStore(store);
    const first = await screen.findByRole('button', { name: /^Выдача токена/ });

    await user.click(first);
    const heading = await screen.findByRole('heading', { level: 2, name: 'Выдача токена' });

    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(screen.getByRole('article')).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toContain('Открыт контракт: Выдача токена'),
    );
    await user.keyboard('{Escape}');
    const back = await screen.findByRole('button', { name: /^Выдача токена/ });

    await waitFor(() => expect(document.activeElement).toBe(back));
  });

  it('FR-79: a chain through a queue is read-only and its message detail opens the edge', async () => {
    const user = userEvent.setup();
    const msg = (id: string) =>
      ({
        id,
        form: 'async',
        name: 'OrderCreated',
        channel: 'orders',
        direction: 'forward',
      }) as Contract;
    const store = readyStore(
      [n('s', 'service', 'Заказы'), n('q', 'queue', 'Шина'), n('t', 'service', 'Оплата')],
      [e('e1', 'async', 's', 'q'), e('e2', 'async', 'q', 't')],
      { e1: [msg('m1')], e2: [msg('m2')] },
    );
    const { onSelectionChange } = mountStore(store, {
      kind: 'chain',
      queueId: 'q',
      edges: ['e1', 'e2'],
    });
    const rows = within(await screen.findByRole('list')).getAllByRole('listitem');

    expect(rows.length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /Добавить/ })).toBeNull();
    await user.click(within(rows[0]!).getByRole('button'));
    await user.click(await screen.findByRole('button', { name: 'Открыть на связи Заказы — Шина' }));
    expect(onSelectionChange).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'edge', edgeId: 'e1' }),
    );
  });

  it('С-18 in the view: the index promised 5, the list shows the 3 of the file', async () => {
    const w = await world({
      index: { e1: 4, e2: 1 },
      c: ({ alpha }) => docOf(alpha, { e1: [http('c1'), http('c2'), http('c3')] }),
    });

    mountSession(w);
    await act(async () => {
      await w.open().contracts.enter();
    });
    const rows = within(await screen.findByRole('list')).getAllByRole('listitem');

    expect(rows).toHaveLength(3);
  });
});
