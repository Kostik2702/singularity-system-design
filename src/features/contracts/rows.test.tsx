import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import { i18n } from '@/i18n';
import en from '@/i18n/locales/contracts/en.json';
import ru from '@/i18n/locales/contracts/ru.json';
import uk from '@/i18n/locales/contracts/uk.json';
import { buildListModel, trimTags } from './rows';
import { createContractsSliceSnapshot } from './slice';
import { createEdge, mount, newStore, createNode } from './test-support';

afterEach(cleanup);

const FORMS: { type: string; contract: Contract }[] = [
  {
    type: 'http',
    contract: {
      id: 'c',
      form: 'http',
      method: 'POST',
      path: '/oauth/token',
      responses: [
        { id: 'a', status: 200 },
        { id: 'b', status: 401 },
      ],
    } as Contract,
  },
  {
    type: 'grpc',
    contract: {
      id: 'c',
      form: 'grpc',
      service: 'Auth',
      method: 'Login',
      call: 'server-streaming',
      request: { message: 'LoginRequest' },
      response: { message: 'LoginReply' },
      errors: [{ id: 'e', status: 'UNAUTHENTICATED' }],
    } as Contract,
  },
  {
    type: 'websocket',
    contract: {
      id: 'c',
      form: 'websocket',
      message: { name: 'subscribe', direction: 'forward' },
      replies: [{ id: 'r', name: 'subscribed', direction: 'backward' }],
    } as Contract,
  },
  {
    type: 'async',
    contract: {
      id: 'c',
      form: 'async',
      name: 'OrderCreated',
      channel: 'orders',
      direction: 'forward',
    } as Contract,
  },
  {
    type: 'data',
    contract: {
      id: 'c',
      form: 'data',
      operation: 'read',
      object: 'orders',
      result: [{ id: 'f', name: 'id', type: 'string' }],
    } as Contract,
  },
  {
    type: 'generic',
    contract: {
      id: 'c',
      form: 'generic',
      operation: 'Sync',
      errors: [{ id: 'e', code: 'E_TIMEOUT' }],
    } as Contract,
  },
];

function modelOf(type: string, contract: Contract) {
  const store = newStore(
    [createNode('a', 'service'), createNode('b', 'service')],
    [createEdge({ id: 'e1', type, from: 'a', to: 'b' })],
    { e1: [contract] },
  );
  const slice = createContractsSliceSnapshot(store, { kind: 'edge', edgeId: 'e1' })();

  return { store, model: buildListModel(slice)! };
}

type Tone = 'success' | 'danger';
/**
 * Ожидания - литералы из docs/contracts/ux.md, не из describeContract (SSD-540):
 * подписи шагов - таблица «Части и стрелки по формам» (ux.md:153-161: `POST /oauth/token`,
 * `Login(LoginRequest)`, `read orders`, `OrderCreated @ orders`; пунктир - Async);
 * успешные исходы - тон `success`, ошибки - `danger` (ux.md:117); исходы стоят на стрелке справа
 * налево (ux.md:144), Async на связи - одна пунктирная стрелка без исходов (ux.md:126, 158).
 */
const EXPECTED: Record<
  string,
  { label: string; dashed: boolean; outcomes: { text: string; tone: Tone }[] | null }
> = {
  http: {
    label: 'POST /oauth/token',
    dashed: false,
    outcomes: [
      { text: '200', tone: 'success' },
      { text: '401', tone: 'danger' },
    ],
  },
  grpc: {
    label: 'Login(LoginRequest)',
    dashed: false,
    outcomes: [
      { text: 'LoginReply', tone: 'success' },
      { text: 'UNAUTHENTICATED', tone: 'danger' },
    ],
  },
  websocket: {
    label: 'subscribe',
    dashed: false,
    outcomes: [{ text: 'subscribed', tone: 'success' }],
  },
  async: { label: 'OrderCreated @ orders', dashed: true, outcomes: null },
  data: { label: 'read orders', dashed: false, outcomes: [{ text: 'id', tone: 'success' }] },
  generic: { label: 'Sync', dashed: false, outcomes: [{ text: 'E_TIMEOUT', tone: 'danger' }] },
};

describe('строка списка: подпись, стрелки и теги - литералы из ux.md для каждой из шести форм', () => {
  it.each(FORMS)('$type', ({ type, contract }) => {
    const { model } = modelOf(type, contract);
    const want = EXPECTED[type]!;
    const [row] = model.rows;

    expect(row!.steps[0]!.label).toBe(want.label);
    expect(row!.steps[0]!.isDashed).toBe(want.dashed);
    expect(row!.steps[0]!.from).toBe(0);

    if (want.outcomes === null) {
      expect(row!.steps).toHaveLength(1);
    } else {
      expect(row!.steps).toHaveLength(2);
      expect(row!.steps[1]!.tags).toEqual(want.outcomes);
      expect(row!.steps[1]!.from).toBe(1);
    }
  });

  it.each(FORMS)(
    '$type: DOM строки показывает подпись и теги из ux.md',
    async ({ type, contract }) => {
      const { store } = modelOf(type, contract);

      mount(store, { kind: 'edge', edgeId: 'e1' });
      const want = EXPECTED[type]!;
      const row = await screen.findByTestId('contract-row');

      expect(within(row).getByText(want.label, { selector: 'span.font-mono' })).toBeTruthy();

      for (const tag of want.outcomes ?? []) {
        expect(within(row).getAllByText(tag.text).length).toBeGreaterThan(0);
      }
    },
  );

  it('сообщение очереди: роль берётся из группы, строка - одна пунктирная стрелка', () => {
    const { model } = (() => {
      const store = newStore(
        [createNode('s', 'service'), createNode('q', 'queue')],
        [createEdge({ id: 'e1', type: 'async', from: 's', to: 'q' })],
        {
          e1: [
            {
              id: 'm',
              form: 'async',
              name: 'OrderCreated',
              channel: 'orders',
              direction: 'forward',
            } as Contract,
          ],
        },
      );

      return {
        model: buildListModel(
          createContractsSliceSnapshot(store, { kind: 'edge', edgeId: 'e1' })(),
        ),
      };
    })();

    expect(model!.kind).toBe('queue');
    expect(model!.groups.map((group) => group.key)).toEqual(['publishes']);
    expect(model!.rows[0]!.steps).toHaveLength(1);
    expect(model!.rows[0]!.steps[0]!.isDashed).toBe(true);
    expect(model!.rows[0]!.steps[0]!.label).toBe('OrderCreated @ orders');
  });

  it('больше 6 меток - первые 6 и «+N»', () => {
    const tags = Array.from({ length: 11 }, (_, i) => ({
      text: String(200 + i),
      tone: 'success' as const,
    }));

    expect(trimTags(tags)).toEqual({ shown: tags.slice(0, 6), hidden: 5 });
    expect(trimTags(tags.slice(0, 6)).hidden).toBe(0);
  });
});

describe('SSD-665: ключ строки уникален, синтетический ключ строки без id не пересекается с id контрактов', () => {
  const keysOf = (records: unknown[], edgeId = 'e1') => {
    const store = newStore(
      [createNode('a', 'client'), createNode('b', 'service')],
      [createEdge({ id: edgeId, type: 'http', from: 'a', to: 'b' })],
      { [edgeId]: records as Contract[] },
    );
    const model = buildListModel(createContractsSliceSnapshot(store, { kind: 'edge', edgeId })())!;

    return model.rows.map((row) => row.key);
  };

  const http = (id: string) => ({ id, form: 'http', method: 'GET', path: `/${id}` });

  it('[null, {id:"#0"}]: два разных ключа', () => {
    const keys = keysOf([null, http('#0')]);

    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
  });

  it('[{id:"#1"}, 0, {id:"#1x"}]: ключи уникальны, ключ строки с id остаётся «связь/id»', () => {
    const keys = keysOf([http('#1'), 0, http('#1x')]);

    expect(new Set(keys).size).toBe(3);
    expect(keys[0]).toBe('e1/#1');
    expect(keys[2]).toBe('e1/#1x');
  });

  it('несколько строк без id и любые id вида «#N», «#N…», «/…»: ключи уникальны', () => {
    const ids = ['#0', '#1', '#2', '#3', '#0x', '/#0', '#', ''];
    const keys = keysOf([null, 0, 'x', { form: 'http' }, ...ids.map((id) => http(id))]);

    expect(new Set(keys).size).toBe(keys.length);
  });

  it('ключ строки без id не начинается с «связь/», даже если id связи содержит «#» или «/»', () => {
    for (const edgeId of ['e1', 'e#1', 'e/1', 'e1/#0']) {
      const [noId, own] = keysOf([null, http('#0')], edgeId) as [string, string];

      expect(noId.startsWith(`${edgeId}/`)).toBe(false);
      expect(own).toBe(`${edgeId}/#0`);
    }
  });
});

describe('SSD-668: два контракта связи с одним настоящим id - разные ключи строки', () => {
  const keysOf = (records: unknown[]) => {
    const store = newStore(
      [createNode('a', 'client'), createNode('b', 'service')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: records as Contract[] },
    );
    const model = buildListModel(
      createContractsSliceSnapshot(store, { kind: 'edge', edgeId: 'e1' })(),
    )!;

    return model.rows.map((row) => row.key);
  };

  const http = (id: string) => ({ id, form: 'http', method: 'GET', path: `/${id}` });

  it('[{id:"x"}, {id:"x"}]: первая «связь/x», вторая «связь#1»', () => {
    expect(keysOf([http('x'), http('x')])).toEqual(['e1/x', 'e1#1']);
  });

  it('[null, x, x]: ключи уникальны, первая строка с id сохраняет «связь/x»', () => {
    const keys = keysOf([null, http('x'), http('x')]);

    expect(new Set(keys).size).toBe(3);
    expect(keys[1]).toBe('e1/x');
  });

  it('три повтора id и «#N»-id рядом: ключи уникальны', () => {
    const keys = keysOf([http('x'), http('#2'), http('x'), http('x'), http('#2')]);

    expect(new Set(keys).size).toBe(5);
    expect(keys[0]).toBe('e1/x');
    expect(keys[1]).toBe('e1/#2');
  });
});

describe('срез выборки: мемоизация', () => {
  it('та же ссылка при правке листа и чужих полей стора; новая - при правке контракта выборки', () => {
    const { store } = modelOf('http', FORMS[0]!.contract);
    const snap = createContractsSliceSnapshot(store, { kind: 'edge', edgeId: 'e1' });
    const first = snap();

    store.getState().dispatch({ type: 'moveNodes', moves: [{ id: 'a', x: 5, y: 5 }] } as never);
    expect(snap()).toBe(first);
    store.getState().dispatch({
      type: 'setContractValue',
      edgeId: 'e1',
      contractId: 'c',
      path: ['path'],
      value: '/x',
    });
    expect(snap()).not.toBe(first);
  });

  it('до ready контракты и группы - null, концы есть', () => {
    const store = newStore(
      [createNode('a', 'service'), createNode('b', 'service')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      'loading',
    );
    const slice = createContractsSliceSnapshot(store, { kind: 'edge', edgeId: 'e1' })();

    expect(slice.edges[0]!.contracts).toBeNull();
    expect(slice.edges[0]!.from.name).toBe('a');
  });
});

describe('код вида: без выбора по форме, ключи переводов', () => {
  const dir = __dirname;
  const sources = readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\./.test(file) && file !== 'test-support.tsx')
    .map((file) => ({ file, text: readFileSync(join(dir, file), 'utf8') }));

  // Ключ формы пишут строкой или константой `EDGE_TYPE`: проверки читают обе записи как строку.
  const name = '(http|grpc|websocket|async|data|generic)';
  const constant = new RegExp(
    `(?:\\b\\w+\\.)?\\bEDGE_TYPE\\s*(?:\\??\\.\\s*${name}\\b|(?:\\?\\.)?\\[\\s*['"\\x60]${name}['"\\x60]\\s*\\])`,
    'g',
  );
  const spelled = (text: string) => text.replace(constant, "'$1$2'");

  it('нет выбора по форме: константа формы берётся только по имени формы', () => {
    for (const { file, text } of sources) {
      const code = spelled(
        text.replace(/^import\s*\{[^}]*\bEDGE_TYPE\b(?!\s+as\b)[^}]*\}[^;]*;/gm, ''),
      );

      // деструктуризация, другое имя и ключ из переменной прячут форму от проверок ниже
      expect(code, file).not.toMatch(/\bEDGE_TYPE\b/);
      expect(code, file).not.toMatch(
        new RegExp(
          `\\b(const|let|var)\\s+\\w+(\\s*:[^=;]+)?\\s*=\\s*'${name}'(\\s+as const)?\\s*;`,
        ),
      );
    }

    // контроль: замена находит константу в коде вида
    expect(sources.some(({ text }) => spelled(text) !== text)).toBe(true);
  });

  it('нет выбора по форме: меток case с ключами форм нет', () => {
    for (const { file, text } of sources) {
      expect(spelled(text), file).not.toMatch(
        /case ['"](http|grpc|websocket|async|data|generic)['"]/,
      );
    }
  });

  it('нет выбора по форме: сравнений с ключом формы нет сверх названных', () => {
    // Сравнения, что уже есть: сообщение очереди (`async`) и имя поля кода ошибки (`grpc`).
    const KNOWN: Record<string, number> = {
      'detail-model.ts grpc': 1,
      'rows.ts async': 1,
      'use-edit-actions.ts async': 3,
    };
    const key = `['"\\x60](http|grpc|websocket|async|data|generic)['"\\x60]`;
    const comparison = new RegExp(`[=!]==?\\s*${key}|${key}\\s*[=!]==?`, 'g');
    const found: Record<string, number> = {};

    for (const { file, text } of sources) {
      for (const match of spelled(text).matchAll(comparison)) {
        const id = `${file} ${match[1] ?? match[2]}`;

        found[id] = (found[id] ?? 0) + 1;
      }
    }

    expect(Object.entries(found).filter(([id, count]) => count > (KNOWN[id] ?? 0))).toEqual([]);
    // контроль: поиск находит существующее сравнение
    expect(found['rows.ts async']).toBe(1);
  });

  it('каждый литеральный ключ t(...) есть в en.json', () => {
    const flat = new Set<string>();
    const walk = (value: object, path = '') => {
      for (const [key, item] of Object.entries(value)) {
        if (typeof item === 'object') {
          walk(item, `${path}${key}.`);
        } else {
          flat.add(`${path}${key}`.replace(/_(one|other)$/, ''));
        }
      }
    };

    walk(en);
    const missing: string[] = [];

    for (const { file, text } of sources) {
      for (const match of text.matchAll(/\bt\(\s*'([a-zA-Z0-9_.]+)'(?!\s*,\s*\{\s*ns:)/g)) {
        if (!flat.has(match[1]!)) {
          missing.push(`${file}: ${match[1]}`);
        }
      }

      for (const match of text.matchAll(
        /'((?:section|block|example|form|empty|flow)\.[a-zA-Z]+)'/g,
      )) {
        if (!flat.has(match[1]!)) {
          missing.push(`${file}: ${match[1]}`);
        }
      }
    }

    expect(missing).toEqual([]);
  });
});

describe('счётчик: склонения для 0, 1, 2, 5, 11, 21, 22, 101 (FR-19, NFR-12)', () => {
  const EXPECT: Record<string, string[]> = {
    en: [
      '0 contracts',
      '1 contract',
      '2 contracts',
      '5 contracts',
      '11 contracts',
      '21 contracts',
      '22 contracts',
      '101 contracts',
    ],
    ru: [
      '0 контрактов',
      '1 контракт',
      '2 контракта',
      '5 контрактов',
      '11 контрактов',
      '21 контракт',
      '22 контракта',
      '101 контракт',
    ],
    uk: [
      '0 контрактів',
      '1 контракт',
      '2 контракти',
      '5 контрактів',
      '11 контрактів',
      '21 контракт',
      '22 контракти',
      '101 контракт',
    ],
  };

  it.each(['en', 'ru', 'uk'])('%s', async (language) => {
    i18n.addResourceBundle('en', 'contracts', en, true, true);
    i18n.addResourceBundle('ru', 'contracts', ru, true, true);
    i18n.addResourceBundle('uk', 'contracts', uk, true, true);
    await i18n.changeLanguage(language);
    const t = i18n.getFixedT(language, 'contracts') as unknown as (
      key: string,
      options: object,
    ) => string;

    expect([0, 1, 2, 5, 11, 21, 22, 101].map((count) => t('count', { count }))).toEqual(
      EXPECT[language],
    );
    await i18n.changeLanguage('en');
  });
});

describe('счётчик предупреждений: склонения (SSD-563)', () => {
  const EXPECT: Record<string, string[]> = {
    en: ['1 warning', '2 warnings', '5 warnings'],
    ru: ['1 предупреждение', '2 предупреждения', '5 предупреждений', '21 предупреждение'],
    uk: ['1 попередження', '2 попередження', '5 попереджень', '21 попередження'],
  };
  const COUNTS = [1, 2, 5, 21];

  it.each(['en', 'ru', 'uk'])('%s', async (language) => {
    i18n.addResourceBundle('en', 'contracts', en, true, true);
    i18n.addResourceBundle('ru', 'contracts', ru, true, true);
    i18n.addResourceBundle('uk', 'contracts', uk, true, true);
    await i18n.changeLanguage(language);
    const t = i18n.getFixedT(language, 'contracts') as unknown as (
      key: string,
      options: object,
    ) => string;

    expect(
      COUNTS.slice(0, EXPECT[language]!.length).map((count) => t('warningCount', { count })),
    ).toEqual(EXPECT[language]);
    await i18n.changeLanguage('en');
  });
});

describe('repeated id of a queue message: each row is its own record (SSD-820)', () => {
  const message = (id: string, name: string, direction = 'forward'): Contract =>
    ({ id, form: 'async', name, channel: 'orders', direction }) as Contract;
  const listOf = (e1: Contract[], selection: 'edge' | 'chain' = 'edge', e2: Contract[] = []) => {
    const store = newStore(
      [createNode('s', 'service'), createNode('q', 'queue'), createNode('b', 'service')],
      [
        createEdge({ id: 'e1', type: 'async', from: 's', to: 'q' }),
        createEdge({ id: 'e2', type: 'async', from: 'q', to: 'b' }),
      ],
      { e1, e2 },
    );
    const chosenSelection =
      selection === 'edge'
        ? ({ kind: 'edge', edgeId: 'e1' } as const)
        : ({ kind: 'chain', queueId: 'q', edges: ['e1', 'e2'] } as const);

    return buildListModel(createContractsSliceSnapshot(store, chosenSelection)())!;
  };

  const groupsOf = (model: ReturnType<typeof listOf>) =>
    model.groups.map((group) => [group.key, group.rows.map((row) => row.index)]);

  it('a repeat of an unread form takes its own role, whichever stands first', () => {
    expect(groupsOf(listOf([message('x', 'F1'), message('x', 'F2', 'backward')]))).toEqual([
      ['publishes', [0]],
      ['reads', [1]],
    ]);
    expect(groupsOf(listOf([message('x', 'F2', 'backward'), message('x', 'F1')]))).toEqual([
      ['publishes', [1]],
      ['reads', [0]],
    ]);
  });

  it('a record of another form takes no role from the repeat that shares its id', () => {
    const other = { id: 'x', form: 'http', method: 'GET', path: '/a' } as Contract;

    expect(groupsOf(listOf([other, message('x', 'F1')]))).toEqual([
      ['publishes', [1]],
      ['other', [0]],
    ]);
  });

  it('the "repeated message" mark goes by name, channel and direction, not by id', () => {
    const marked = (rows: Contract[]) =>
      listOf(rows)
        .rows.filter((row) => row.isDuplicateMessage)
        .map((row) => row.index);

    expect(marked([message('x', 'F1'), message('x', 'F2'), message('y', 'F2')])).toEqual([1, 2]);
    expect(marked([message('x', 'F1'), message('x', 'F2')])).toEqual([]);
  });

  it('the chain row of a repeat is the repeat: place key, own name, own peer', () => {
    const model = listOf([message('x', 'F1'), message('x', 'F2')], 'chain', [
      message('x', 'F1'),
      message('x', 'F2'),
    ]);

    expect(
      model.rows.map((row) => [
        row.key,
        row.index,
        row.description.title,
        row.steps[0]!.label,
        row.peer,
      ]),
    ).toEqual([
      ['e1/x', 0, 'F1 @ orders', 'F1 @ orders', { edgeId: 'e2', contractId: 'x' }],
      ['e1#1', 1, 'F2 @ orders', 'F2 @ orders', { edgeId: 'e2', contractId: 'x', index: 1 }],
    ]);
    expect(model.rows.map((row) => row.hasDuplicateId)).toEqual([false, true]);
  });
});
