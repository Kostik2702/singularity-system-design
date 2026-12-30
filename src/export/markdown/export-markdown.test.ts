import { describe, expect, it } from 'vitest';
import type { MarkdownLabels } from '@/common/types/export/export-markdown';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { ProjectFile } from '@/common/types/model/schema/project-file';
import type { SchemaEdge, SchemaFile, SchemaNode } from '@/common/types/model/schema/schema';
import { emptyContractsFile, markExactNumbers } from '@/model/contracts';
import { blankSchema } from '@/model/fixtures';
import { createContractsMarkdown } from '@/export/contracts';
import { RU_LABELS } from '@/export/contracts/labels.fixture';
import {
  exportProjectIndexMarkdown,
  exportSchemaMarkdown,
  schemaFileStem,
  schemaMarkdownFileName,
} from './index';

const LABELS: MarkdownLabels = {
  nodes: 'Узлы',
  edges: 'Связи',
  notes: 'Заметки',
  schemas: 'Схемы',
  fields: { tech: 'Технология' },
};

function createNode(
  id: string,
  type: string,
  { name, extra = {} }: { name: string; extra?: Partial<SchemaNode> },
): SchemaNode {
  return { id, type, name, ...extra };
}

function createEdge(
  id: string,
  type: string,
  { from, to, extra = {} }: { from: string; to: string; extra?: Partial<SchemaEdge> },
): SchemaEdge {
  return { id, type, from: { node: from }, to: { node: to }, ...extra };
}

function buildSchema(name: string, nodes: SchemaNode[], edges: SchemaEdge[] = []): SchemaFile {
  return blankSchema({ name, nodes, edges });
}

const CHAT = buildSchema(
  'Обзор системы',
  [
    createNode('n_ui', 'client', { name: 'Chat UI', extra: { props: { tech: 'React' } } }),
    createNode('n_gw', 'gateway', { name: 'API Gateway' }),
    createNode('n_srv', 'service', {
      name: 'Chat Server',
      extra: {
        description: 'Держит соединения с клиентами',
        props: { tech: 'Go' },
      },
    }),
    createNode('n_db', 'database', {
      name: 'Messages DB',
      extra: { props: { tech: 'PostgreSQL' } },
    }),
    createNode('n_cache', 'cache', {
      name: 'Session Cache',
      extra: { description: 'Хранит сессии.' },
    }),
    createNode('n_q', 'queue', { name: 'Push Queue', extra: { props: { tech: 'Kafka' } } }),
    createNode('n_push', 'external', {
      name: 'Push Provider',
      extra: { description: 'Доставляет уведомления' },
    }),
    createNode('n_note', 'note', {
      name: 'Вопрос',
      extra: { description: 'Нужен ли офлайн-режим' },
    }),
  ],
  [
    createEdge('e_ws', 'websocket', {
      from: 'n_ui',
      to: 'n_srv',
      extra: { name: 'Обмен сообщениями' },
    }),
    createEdge('e_http', 'http', {
      from: 'n_ui',
      to: 'n_gw',
      extra: {
        name: 'Авторизация',
        description: 'Токен в заголовке',
      },
    }),
    createEdge('e_grpc', 'grpc', { from: 'n_gw', to: 'n_srv', extra: { name: 'Маршрутизация' } }),
    createEdge('e_db', 'data', { from: 'n_srv', to: 'n_db' }),
    createEdge('e_q', 'async', { from: 'n_srv', to: 'n_q', extra: { name: 'Уведомления' } }),
    createEdge('e_push', 'async', { from: 'n_q', to: 'n_push', extra: { name: 'Отправка' } }),
  ],
);

const CHAT_EXPECTED = `# Обзор системы

## Узлы
- **Chat UI** (client). Технология: React.
- **API Gateway** (gateway)
- **Chat Server** (service) — Держит соединения с клиентами. Технология: Go.
- **Messages DB** (database). Технология: PostgreSQL.
- **Session Cache** (cache) — Хранит сессии.
- **Push Queue** (queue). Технология: Kafka.
- **Push Provider** (external) — Доставляет уведомления.

## Связи
- Chat UI ↔ Chat Server, WebSocket: Обмен сообщениями.
- Chat UI → API Gateway, HTTP: Авторизация. Токен в заголовке.
- API Gateway → Chat Server, gRPC: Маршрутизация.
- Chat Server → Messages DB, Data.
- Chat Server → Push Queue, Async: Уведомления.
- Push Queue → Push Provider, Async: Отправка.

## Заметки
- **Вопрос** — Нужен ли офлайн-режим.
`;

describe('exportSchemaMarkdown', () => {
  it('renders the chat example exactly', () => {
    expect(exportSchemaMarkdown(CHAT, LABELS)).toBe(CHAT_EXPECTED);
  });

  it('gives the hand-written text on every call and for another key order, and leaves the input untouched', () => {
    const reversedKeys = <Value extends object>(value: Value): Value =>
      Object.fromEntries(Object.entries(value).reverse()) as Value;
    const shuffled: SchemaFile = {
      ...reversedKeys(CHAT),
      nodes: CHAT.nodes.map((node) =>
        reversedKeys({ ...node, props: node.props && reversedKeys(node.props) }),
      ),
      edges: CHAT.edges.map((edge) => reversedKeys(edge)),
    };
    const before = structuredClone(CHAT);
    const first = exportSchemaMarkdown(CHAT, LABELS);

    expect(first).toBe(CHAT_EXPECTED);
    expect(exportSchemaMarkdown(CHAT, LABELS)).toBe(CHAT_EXPECTED);
    expect(exportSchemaMarkdown(shuffled, LABELS)).toBe(CHAT_EXPECTED);
    expect(CHAT).toEqual(before);
    expect(first.endsWith('\n')).toBe(true);
    expect(first.endsWith('\n\n')).toBe(false);
    expect(/[ \t]$/m.test(first)).toBe(false);
  });

  it('exports an empty schema as the title only', () => {
    expect(exportSchemaMarkdown(buildSchema('Пусто', []), LABELS)).toBe('# Пусто\n');
  });

  it('puts a schema of notes only into the notes section', () => {
    const schema = buildSchema('Заметки', [
      createNode('a', 'note', { name: 'Первая' }),
      createNode('b', 'note', { name: 'Вторая', extra: { description: 'Текст' } }),
    ]);

    expect(exportSchemaMarkdown(schema, LABELS)).toBe(
      '# Заметки\n\n## Заметки\n- **Первая**\n- **Вторая** — Текст.\n',
    );
  });

  it('marks a two-way edge with a double arrow and a one-way edge with a single arrow', () => {
    const schema = buildSchema(
      'S',
      [createNode('a', 'client', { name: 'A' }), createNode('b', 'service', { name: 'B' })],
      [
        createEdge('e1', 'websocket', { from: 'a', to: 'b' }),
        createEdge('e2', 'http', { from: 'a', to: 'b' }),
      ],
    );

    expect(exportSchemaMarkdown(schema, LABELS)).toBe(
      '# S\n\n## Узлы\n- **A** (client)\n- **B** (service)\n\n## Связи\n- A ↔ B, WebSocket.\n- A → B, HTTP.\n',
    );
  });

  it('describes an edge from a node to itself with that one node at both ends, in file order', () => {
    const schema = buildSchema(
      'S',
      [
        createNode('a', 'service', { name: 'Chat Server' }),
        createNode('b', 'database', { name: 'DB' }),
      ],
      [
        createEdge('e1', 'http', { from: 'a', to: 'b' }),
        createEdge('e2', 'async', {
          from: 'a',
          to: 'a',
          extra: {
            name: 'Повтор отправки',
            description: 'Раз в минуту',
          },
        }),
        createEdge('e3', 'websocket', { from: 'b', to: 'b' }),
      ],
    );

    expect(exportSchemaMarkdown(schema, LABELS)).toBe(
      '# S\n\n## Узлы\n- **Chat Server** (service)\n- **DB** (database)\n\n## Связи\n' +
        '- Chat Server → DB, HTTP.\n' +
        '- Chat Server → Chat Server, Async: Повтор отправки. Раз в минуту.\n' +
        '- DB ↔ DB, WebSocket.\n',
    );
  });

  it('prints an unknown node type and an unknown edge type by their keys', () => {
    const schema = buildSchema(
      'S',
      [createNode('a', 'mainframe', { name: 'A' }), createNode('b', 'service', { name: 'B' })],
      [createEdge('e1', 'carrier-pigeon', { from: 'a', to: 'b', extra: { name: 'Письмо' } })],
    );

    expect(exportSchemaMarkdown(schema, LABELS)).toBe(
      '# S\n\n## Узлы\n- **A** (mainframe)\n- **B** (service)\n\n## Связи\n- A → B, carrier-pigeon: Письмо.\n',
    );
  });

  it('escapes Markdown specials in titles, names and descriptions', () => {
    const schema = buildSchema(
      '#1 *Title*',
      [
        createNode('a', 'service', {
          name: 'a_b [x] `c` <d> e|f \\g',
          extra: {
            description: '# not *a* heading_',
          },
        }),
      ],
      [
        createEdge('e1', 'http', {
          from: 'a',
          to: 'a',
          extra: { name: '*bold*', description: '[link](u)' },
        }),
      ],
    );

    expect(exportSchemaMarkdown(schema, LABELS)).toBe(
      [
        '# \\#1 \\*Title\\*',
        '',
        '## Узлы',
        '- **a\\_b \\[x\\] \\`c\\` \\<d> e\\|f \\\\g** (service) — \\# not \\*a\\* heading\\_.',
        '',
        '## Связи',
        '- a\\_b \\[x\\] \\`c\\` \\<d> e\\|f \\\\g → a\\_b \\[x\\] \\`c\\` \\<d> e\\|f \\\\g, HTTP: \\*bold\\*. \\[link\\](u).',
        '',
      ].join('\n'),
    );
  });

  it('turns line breaks in names into spaces and keeps a multi-line description in one list item', () => {
    const schema = buildSchema('Two\nlines', [
      createNode('a', 'service', {
        name: 'Chat\r\nServer',
        extra: {
          description: 'Первая строка.\n\nВторая\nстрока',
        },
      }),
    ]);

    expect(exportSchemaMarkdown(schema, LABELS)).toBe(
      '# Two lines\n\n## Узлы\n- **Chat Server** (service) — Первая строка. Вторая строка.\n',
    );
  });

  it('keeps unknown props as "key: value" after the registry fields and skips empty values', () => {
    const schema = buildSchema('S', [
      createNode('a', 'service', {
        name: 'A',
        extra: {
          props: {
            owner: 'team_x',
            tech: 'Go',
            empty: '',
            blank: '  ',
            none: null,
            n: 3,
            flag: false,
            list: [],
          },
        },
      }),
    ]);

    expect(exportSchemaMarkdown(schema, LABELS)).toBe(
      '# S\n\n## Узлы\n- **A** (service). Технология: Go. owner: team\\_x. n: 3. flag: false.\n',
    );
  });

  it('prints props of an unknown node type and of an edge as "key: value"', () => {
    const schema = buildSchema(
      'S',
      [
        createNode('a', 'mainframe', { name: 'A', extra: { props: { tech: 'COBOL' } } }),
        createNode('b', 'service', { name: 'B' }),
      ],
      [createEdge('e1', 'http', { from: 'a', to: 'b', extra: { props: { timeout: '5s' } } })],
    );

    expect(exportSchemaMarkdown(schema, LABELS)).toBe(
      '# S\n\n## Узлы\n- **A** (mainframe). tech: COBOL.\n- **B** (service)\n\n## Связи\n- A → B, HTTP. timeout: 5s.\n',
    );
  });

  it('falls back to the field key when labels have no caption for it', () => {
    const schema = buildSchema('S', [
      createNode('a', 'service', { name: 'A', extra: { props: { tech: 'Go' } } }),
    ]);

    expect(exportSchemaMarkdown(schema, { ...LABELS, fields: {} })).toBe(
      '# S\n\n## Узлы\n- **A** (service). tech: Go.\n',
    );
  });

  it('does not fail on an edge to a missing node and prints its id', () => {
    const schema = buildSchema(
      'S',
      [createNode('a', 'service', { name: 'A' })],
      [createEdge('e1', 'http', { from: 'a', to: 'n_gone' })],
    );

    expect(exportSchemaMarkdown(schema, LABELS)).toBe(
      '# S\n\n## Узлы\n- **A** (service)\n\n## Связи\n- A → n\\_gone, HTTP.\n',
    );
  });

  it('does not fail on a node without a name and prints its id', () => {
    const schema = buildSchema(
      '',
      [
        createNode('n_1', 'service', { name: '' }),
        createNode('n_2', 'note', { name: '  ', extra: { description: 'x' } }),
      ],
      [createEdge('e1', 'async', { from: 'n_1', to: 'n_1' })],
    );

    expect(exportSchemaMarkdown(schema, LABELS)).toBe(
      '# sch\\_1\n\n## Узлы\n- **n\\_1** (service)\n\n## Связи\n- n\\_1 → n\\_1, Async.\n\n## Заметки\n- **n\\_2** — x.\n',
    );
  });

  it('does not treat names like constructor or toString specially', () => {
    const schema = buildSchema('S', [
      createNode('a', 'constructor', {
        name: 'toString',
        extra: { props: { constructor: 'c', tech: 'T' } },
      }),
    ]);

    expect(exportSchemaMarkdown(schema, { ...LABELS, fields: {} })).toBe(
      '# S\n\n## Узлы\n- **toString** (constructor). constructor: c. tech: T.\n',
    );
  });
});

const PROJECT: ProjectFile = {
  formatVersion: 1,
  id: 'prj_1',
  name: 'Chat *app*',
  createdAt: '2026-12-06T10:00:00Z',
  updatedAt: '2026-12-06T10:00:00Z',
  schemas: [
    { id: 's1', file: 'schemas/system-overview.json', name: 'Обзор системы' },
    { id: 's2', file: 'schemas/message exchange (v2).json', name: 'Обмен [сообщениями]' },
  ],
};

describe('exportProjectIndexMarkdown', () => {
  it('lists schemas in manifest order as links to the spec files', () => {
    expect(exportProjectIndexMarkdown(PROJECT, LABELS)).toBe(
      [
        '# Chat \\*app\\*',
        '',
        '## Схемы',
        '- [Обзор системы](system-overview.md)',
        '- [Обмен \\[сообщениями\\]](message%20exchange%20%28v2%29.md)',
        '',
      ].join('\n'),
    );
  });

  it('exports a project without schemas as the title only', () => {
    expect(exportProjectIndexMarkdown({ ...PROJECT, schemas: [] }, LABELS)).toBe(
      '# Chat \\*app\\*\n',
    );
  });
});

describe('schemaFileStem', () => {
  it.each([
    ['schemas/system-overview.json', 'system-overview'],
    ['schemas\\win.json', 'win'],
    ['plain.json', 'plain'],
    ['schemas/a.b.json', 'a.b'],
    ['schemas/noext', 'noext'],
    ['schemas/.hidden', '.hidden'],
  ])('%s -> %s', (file, expected) => {
    expect(schemaFileStem({ file })).toBe(expected);
  });

  it('is the markdown name without its extension', () => {
    const file = 'schemas/a.b.json';

    expect(schemaMarkdownFileName({ file })).toBe(`${schemaFileStem({ file })}.md`);
  });
});

describe('schemaMarkdownFileName', () => {
  it.each([
    ['schemas/system-overview.json', 'system-overview.md'],
    ['schemas\\win.json', 'win.md'],
    ['plain.json', 'plain.md'],
    ['schemas/a.b.json', 'a.b.md'],
    ['schemas/noext', 'noext.md'],
  ])('%s -> %s', (file, expected) => {
    expect(schemaMarkdownFileName({ file })).toBe(expected);
  });
});

describe('exportSchemaMarkdown: layout is not meaning', () => {
  const bent: SchemaFile = {
    ...CHAT,
    layout: {
      nodes: { n_ui: { x: 10, y: 20 } },
      edges: Object.fromEntries(
        CHAT.edges.map((edge) => [
          edge.id,
          {
            waypoints: [
              { x: 5, y: 7 },
              { x: 50, y: 70 },
            ],
          },
        ]),
      ),
    },
  };
  const unbent: SchemaFile = { ...CHAT, layout: { nodes: { n_ui: { x: 10, y: 20 } }, edges: {} } };

  it('the same schema with and without bends gives the same bytes', () => {
    expect(CHAT.edges.length).toBeGreaterThan(0);
    expect(exportSchemaMarkdown(bent, LABELS)).toBe(exportSchemaMarkdown(unbent, LABELS));
    expect(exportSchemaMarkdown(bent, LABELS)).toBe(exportSchemaMarkdown(CHAT, LABELS));
  });

  it('control: a change of meaning does change the text', () => {
    const renamed = {
      ...bent,
      edges: bent.edges.map((edge, i) => (i === 0 ? { ...edge, name: 'other' } : edge)),
    };

    expect(exportSchemaMarkdown(renamed, LABELS)).not.toBe(exportSchemaMarkdown(bent, LABELS));
  });
});

describe('exportSchemaMarkdown: contracts (FR-102, FR-110)', () => {
  const renderer = createContractsMarkdown(RU_LABELS);
  const withContracts = (edges: ContractsFile['edges']): ContractsFile => ({
    ...emptyContractsFile(CHAT.id),
    edges,
  });
  const firstEdge = CHAT.edges[0]!;
  const doc = withContracts({
    [firstEdge.id]: [{ id: 'c1', form: 'http', method: 'GET', path: '/ping' }],
  });

  it('S-17.2: an empty document and no third parameter give the same bytes', () => {
    const plain = exportSchemaMarkdown(CHAT, LABELS);

    expect(plain).toBe(CHAT_EXPECTED);
    expect(exportSchemaMarkdown(CHAT, LABELS, { doc: emptyContractsFile(CHAT.id), renderer })).toBe(
      plain,
    );
    expect(
      exportSchemaMarkdown(CHAT, LABELS, { doc: withContracts({ e_gone: [] }), renderer }),
    ).toBe(plain);
  });

  it('the section stands after the edges and before the notes', () => {
    const noted = buildSchema(
      'Обзор',
      [
        createNode('n_a', 'service', { name: 'A' }),
        createNode('n_b', 'service', { name: 'B' }),
        createNode('n_n', 'note', { name: 'Заметка' }),
      ],
      [createEdge('e_1', 'http', { from: 'n_a', to: 'n_b' })],
    );
    const out = exportSchemaMarkdown(noted, LABELS, {
      doc: withContracts({ e_1: [{ id: 'c1', form: 'http', method: 'GET', path: '/ping' }] }),
      renderer,
    });
    const at = (heading: string): number => out.indexOf(`## ${heading}`);

    expect(at('Связи')).toBeGreaterThan(-1);
    expect(at('Связи')).toBeLessThan(at('Контракты'));
    expect(at('Контракты')).toBeLessThan(at('Заметки'));
  });

  it('a record of an edge that is not in the schema is not exported', () => {
    expect(
      exportSchemaMarkdown(CHAT, LABELS, {
        doc: withContracts({ e_gone: [{ id: 'c1', form: 'http', method: 'GET', path: '/x' }] }),
        renderer,
      }),
    ).not.toContain('/x');
  });

  it('two exports of one model give the same bytes', () => {
    const markdown = exportSchemaMarkdown(CHAT, LABELS, { doc, renderer });

    expect(markdown).toContain('## Контракты');
    expect(exportSchemaMarkdown(CHAT, LABELS, { doc, renderer })).toBe(markdown);
  });

  it('a document without a renderer is a programmer error', () => {
    expect(() => exportSchemaMarkdown(CHAT, LABELS, { doc } as never)).toThrow(
      /both the document and the renderer/,
    );
    expect(() => exportSchemaMarkdown(CHAT, LABELS, { renderer } as never)).toThrow(
      /both the document and the renderer/,
    );
  });
});

describe('SSD-809', () => {
  it('a node name with 100 000 spaces is flattened in no more than 50 ms', () => {
    const name = `x${' '.repeat(100_000)}y`;
    const spaced = buildSchema('S', [{ id: 'n', type: 'service', name }]);
    let best = Infinity;
    let text = '';

    for (let i = 0; i < 3 && best > 50; i += 1) {
      const start = performance.now();

      text = exportSchemaMarkdown(spaced, LABELS);
      best = Math.min(best, performance.now() - start);
    }

    expect(text).toContain(name);
    expect(best).toBeLessThanOrEqual(50);
  }, 60_000);

  it('the index links the names it is given', () => {
    const entry = { id: 's', file: 'schemas/index.json', name: '', updatedAt: '' };
    const text = exportProjectIndexMarkdown(
      { formatVersion: 1, id: 'p', name: 'P', createdAt: '', updatedAt: '', schemas: [entry] },
      LABELS,
      () => 'index-2.md',
    );

    expect(text).toContain('- [index-2.md](index-2.md)');
  });
});

describe('SSD-844: numbers the app cannot keep', () => {
  const exportLine = (props: string): string =>
    exportSchemaMarkdown(
      buildSchema('S', [
        createNode('n', 'service', {
          name: 'N',
          extra: {
            props: JSON.parse(markExactNumbers(props)) as Record<string, unknown>,
          },
        }),
      ]),
      LABELS,
    )
      .split('\n')
      .find((line) => line.startsWith('- **N**'))!;

  it.each([
    ['{"v":1e400}', 'v: 1e400.'],
    ['{"v":-0}', 'v: -0.'],
    ['{"v":{"a":[1e400,{"b":-0}]}}', 'v: {"a":\\[1e400,{"b":-0}\\]}.'],
    ['{"v":"{\\"\\\\u0000n\\": \\"1e400\\"}"}', 'v: {"\\\\u0000n": "1e400"}.'],
    ['{"tech":1e400}', 'Технология: 1e400.'],
  ])('%s is written as %s', (props, expected) => {
    expect(exportLine(props)).toBe(`- **N** (service). ${expected}`);
  });
});
