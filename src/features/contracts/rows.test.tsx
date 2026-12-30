import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import { i18n } from '@/i18n';
import en from '@/i18n/locales/contracts/en.json';
import ru from '@/i18n/locales/contracts/ru.json';
import uk from '@/i18n/locales/contracts/uk.json';
import { createNode } from '@/model/fixtures-graph';
import { buildListModel, trimTags } from './rows';
import { createContractsSliceSnapshot } from './slice';
import { createEdge, mount, newStore } from './test-support';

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
 * Expected values are literals from docs/contracts/ux.md, not from describeContract: the step captions of "Parts and
 * arrows by form"; successful outcomes have tone `success`, errors `danger`; outcomes point right to left, Async on a
 * connection is one dashed arrow.
 */
const EXPECTED: Record<
  string,
  { label: string; isDashed: boolean; outcomes: { text: string; tone: Tone }[] | null }
> = {
  http: {
    label: 'POST /oauth/token',
    isDashed: false,
    outcomes: [
      { text: '200', tone: 'success' },
      { text: '401', tone: 'danger' },
    ],
  },
  grpc: {
    label: 'Login(LoginRequest)',
    isDashed: false,
    outcomes: [
      { text: 'LoginReply', tone: 'success' },
      { text: 'UNAUTHENTICATED', tone: 'danger' },
    ],
  },
  websocket: {
    label: 'subscribe',
    isDashed: false,
    outcomes: [{ text: 'subscribed', tone: 'success' }],
  },
  async: { label: 'OrderCreated @ orders', isDashed: true, outcomes: null },
  data: { label: 'read orders', isDashed: false, outcomes: [{ text: 'id', tone: 'success' }] },
  generic: { label: 'Sync', isDashed: false, outcomes: [{ text: 'E_TIMEOUT', tone: 'danger' }] },
};

describe('list row: caption, arrows and tags are the ux.md literals for each of the six forms', () => {
  it.each(FORMS)('$type', ({ type, contract }) => {
    const { model } = modelOf(type, contract);
    const want = EXPECTED[type]!;
    const [row] = model.rows;

    expect(row!.steps[0]!.label).toBe(want.label);
    expect(row!.steps[0]!.isDashed).toBe(want.isDashed);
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
    '$type: the row DOM shows the caption and tags from ux.md',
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

  it('a queue message: the role comes from the group, the row is one dashed arrow', () => {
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

  it('more than 6 labels: the first 6 and "+N"', () => {
    const tags = Array.from({ length: 11 }, (_, i) => ({
      text: String(200 + i),
      tone: 'success' as const,
    }));

    expect(trimTags(tags)).toEqual({ shown: tags.slice(0, 6), hidden: 5 });
    expect(trimTags(tags.slice(0, 6)).hidden).toBe(0);
  });
});

describe('a row key is unique, the synthetic key of a row without an id does not clash with contract ids', () => {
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

  it('[null, {id:"#0"}]: two different keys', () => {
    const keys = keysOf([null, http('#0')]);

    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
  });

  it('[{id:"#1"}, 0, {id:"#1x"}]: the keys are unique, a row with an id keeps "edge/id"', () => {
    const keys = keysOf([http('#1'), 0, http('#1x')]);

    expect(new Set(keys).size).toBe(3);
    expect(keys[0]).toBe('e1/#1');
    expect(keys[2]).toBe('e1/#1x');
  });

  it('several rows without an id and any ids like "#N", "#N…", "/…": the keys are unique', () => {
    const ids = ['#0', '#1', '#2', '#3', '#0x', '/#0', '#', ''];
    const keys = keysOf([null, 0, 'x', { form: 'http' }, ...ids.map((id) => http(id))]);

    expect(new Set(keys).size).toBe(keys.length);
  });

  it('the key of a row without an id does not start with "edge/", even if the edge id has "#" or "/"', () => {
    for (const edgeId of ['e1', 'e#1', 'e/1', 'e1/#0']) {
      const [noId, own] = keysOf([null, http('#0')], edgeId) as [string, string];

      expect(noId.startsWith(`${edgeId}/`)).toBe(false);
      expect(own).toBe(`${edgeId}/#0`);
    }
  });
});

describe('two contracts of an edge with one real id have different row keys', () => {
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

  it('[{id:"x"}, {id:"x"}]: the first is "edge/x", the second "edge#1"', () => {
    expect(keysOf([http('x'), http('x')])).toEqual(['e1/x', 'e1#1']);
  });

  it('[null, x, x]: the keys are unique, the first row with an id keeps "edge/x"', () => {
    const keys = keysOf([null, http('x'), http('x')]);

    expect(new Set(keys).size).toBe(3);
    expect(keys[1]).toBe('e1/x');
  });

  it('three repeats of an id and "#N" ids side by side: the keys are unique', () => {
    const keys = keysOf([http('x'), http('#2'), http('x'), http('x'), http('#2')]);

    expect(new Set(keys).size).toBe(5);
    expect(keys[0]).toBe('e1/x');
    expect(keys[1]).toBe('e1/#2');
  });
});

describe('selection slice: memoization', () => {
  it('the same reference on a sheet edit and other store fields; a new one on a selected contract edit', () => {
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

  it('before ready the contracts and groups are null, the ends are there', () => {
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

describe('view code: no choice by form, translation keys', () => {
  const dir = __dirname;
  const sources = readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\./.test(file) && file !== 'test-support.tsx')
    .map((file) => ({ file, text: readFileSync(join(dir, file), 'utf8') }));

  // The form key is written as a string or as the constant `EDGE_TYPE`: the checks read both spellings as a string.
  const name = '(http|grpc|websocket|async|data|generic)';
  const constant = new RegExp(
    `(?:\\b\\w+\\.)?\\bEDGE_TYPE\\s*(?:\\??\\.\\s*${name}\\b|(?:\\?\\.)?\\[\\s*['"\\x60]${name}['"\\x60]\\s*\\])`,
    'g',
  );
  const spelled = (text: string) => text.replace(constant, "'$1$2'");

  it('no choice by form: a form constant is taken only by the form name', () => {
    for (const { file, text } of sources) {
      const code = spelled(
        text.replace(/^import\s*\{[^}]*\bEDGE_TYPE\b(?!\s+as\b)[^}]*\}[^;]*;/gm, ''),
      );

      // Destructuring, another name and a key from a variable would hide the form from the checks below
      expect(code, file).not.toMatch(/\bEDGE_TYPE\b/);
      expect(code, file).not.toMatch(
        new RegExp(
          `\\b(const|let|var)\\s+\\w+(\\s*:[^=;]+)?\\s*=\\s*'${name}'(\\s+as const)?\\s*;`,
        ),
      );
    }

    // Control: the replacement finds the constant in the code of the view
    expect(sources.some(({ text }) => spelled(text) !== text)).toBe(true);
  });

  it('no choice by form: there are no case labels with form keys', () => {
    for (const { file, text } of sources) {
      expect(spelled(text), file).not.toMatch(
        /case ['"](http|grpc|websocket|async|data|generic)['"]/,
      );
    }
  });

  it('no choice by form: there are no comparisons with a form key beyond the named ones', () => {
    // The comparisons that already exist: the queue message (`async`) and the name of the error code field (`grpc`).
    const KNOWN: Record<string, number> = {
      'detail/detail-model.ts grpc': 1,
      'rows.ts async': 1,
      'edit/use-edit-actions.ts async': 3,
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
    // Control: the search finds an existing comparison
    expect(found['rows.ts async']).toBe(1);
  });

  it('every literal t(...) key is in en.json', () => {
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

describe('counter: plural forms for 0, 1, 2, 5, 11, 21, 22, 101', () => {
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

describe('warning counter: plural forms', () => {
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

describe('repeated id of a queue message: each row is its own record', () => {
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
