import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaEdge, SchemaNode } from '@/common/types/model/schema/schema';
import { emptyContractsFile } from '@/model/contracts';
import { blankSchema } from '@/model/fixtures';
import { RU_LABELS } from './labels.fixture';
import { createContractsMarkdown } from './render';

const renderer = createContractsMarkdown(RU_LABELS);

function createNode(id: string, type: string, name: string): SchemaNode {
  return { id, type, name };
}

function createEdge(
  id: string,
  type: string,
  { from, to, name }: { from: string; to: string; name?: string },
): SchemaEdge {
  const plain: SchemaEdge = { id, type, from: { node: from }, to: { node: to } };

  if (name === undefined) {
    return plain;
  }

  return { ...plain, name };
}

const NODES = [
  createNode('n_web', 'client', 'Web App'),
  createNode('n_auth', 'service', 'Auth Service'),
  createNode('n_q', 'queue', 'Orders Queue'),
  createNode('n_order', 'service', 'Order Service'),
  createNode('n_inv', 'service', 'Inventory'),
  createNode('n_bill', 'service', 'Billing'),
  createNode('n_ana', 'service', 'Analytics'),
  createNode('n_aud', 'service', 'Audit'),
];

const NAMES = new Map(NODES.map((node) => [node.id, node.name] as const));

function doc(edges: Record<string, unknown[]>): ContractsFile {
  return {
    ...emptyContractsFile('s'),
    edges,
  };
}

/** Blocks as the exporter joins them. */
function text(blocks: readonly (readonly string[])[]): string {
  return blocks.map((lines) => lines.join('\n')).join('\n\n');
}

function run(
  schemaEdges: SchemaEdge[],
  edges: Record<string, unknown[]>,
  extra: SchemaNode[] = [],
) {
  return text(
    renderer.render(
      blankSchema({ nodes: [...NODES, ...extra], edges: schemaEdges }),
      doc(edges),
      new Map([...NODES, ...extra].map((node) => [node.id, node.name] as const)),
    ),
  );
}

const LOGIN = createEdge('e_login', 'http', { from: 'n_web', to: 'n_auth', name: 'Вход' });
const TOKEN = {
  id: 'c1',
  form: 'http',
  title: 'Выдача токена',
  method: 'POST',
  path: '/oauth/token',
  description: 'Первая строка\nвторая строка\n\nНовый абзац',
  responsibility: { from: 'Не хранит пароль', to: 'Ограничивает попытки' },
  body: [{ id: 'f1', name: 'user', type: 'string', required: true, description: 'a | b *c*' }],
  responses: [
    { id: 'r1', status: 200, example: '{"token":"x"}' },
    { id: 'r2', status: 401, description: 'Неверный пароль' },
  ],
};

describe('createContractsMarkdown', () => {
  it('FR-47: responses by code under «Ответы», those from 400 under «Ошибки»; an empty part has no heading', () => {
    const responses = [
      { id: 'a', status: 401 },
      { id: 'b', status: 1000 },
      { id: 'c', description: 'прочее' },
      { id: 'd', status: 399 },
      { id: 'e', status: 200 },
    ];
    const out = run([LOGIN], { e_login: [{ ...TOKEN, responses }] });

    expect(out.slice(out.indexOf('**Ответы**'))).toBe(
      [
        '**Ответы**',
        '**Ответ 200**',
        '**Ответ 399**',
        '**Ответ**',
        'прочее',
        '**Ошибки**',
        '**Ответ 401**',
        '**Ответ 1000**',
      ].join('\n\n'),
    );
    const failed = run([LOGIN], {
      e_login: [{ ...TOKEN, responses: [{ id: 'a', status: 404 }, { id: 'b' }] }],
    });

    expect(failed).toContain('**Ошибки**\n\n**Ответ 404**');
    expect(failed).not.toContain('**Ответы**');
  });

  it('FR-52: the side that sends a gRPC stream is named with its role', () => {
    const grpc = createEdge('e_g', 'grpc', { from: 'n_web', to: 'n_auth' });
    const sides = (call: string) =>
      run([grpc], { e_g: [{ id: 'g', form: 'grpc', service: 'S', method: 'M', call }] })
        .split('\n')
        .filter((line) => line.startsWith('- '));
    const from = '- Web App (инициатор';
    const to = '- Auth Service (поставщик';

    expect(sides('unary')).toEqual([`${from})`, `${to})`]);
    expect(sides('server-streaming')).toEqual([`${from})`, `${to}, поток ответов)`]);
    expect(sides('client-streaming')).toEqual([`${from}, поток запросов)`, `${to})`]);
    expect(sides('bidi-streaming')).toEqual([`${from}, поток запросов)`, `${to}, поток ответов)`]);
  });

  it('a description of 200 000 paragraphs is exported whole: the edge, the responsibility, the queue', () => {
    const long = `${'а\n\n'.repeat(199_999)}конец`;
    const http = run([LOGIN], {
      e_login: [{ ...TOKEN, description: long, responsibility: { from: long } }],
    });

    expect(http.split('конец')).toHaveLength(3);
    const queued = run([createEdge('e_pub', 'async', { from: 'n_order', to: 'n_q' })], {
      e_pub: [
        { id: 'm', form: 'async', name: 'OrderPaid', direction: 'forward', description: long },
      ],
    });

    expect(queued.split('конец')).toHaveLength(2);
  });

  it('S-17.1: the section, the edge heading, the contract, the field table and a json example', () => {
    const out = run([LOGIN], { e_login: [TOKEN] });

    expect(out).toContain('## Контракты\n\n### Web App → Auth Service, HTTP: Вход.');
    expect(out).toContain('#### Выдача токена');
    expect(out).toContain('**Подпись:** `POST /oauth/token`');
    expect(out).toContain('| Поле | Тип | Обязательное | Описание |');
    expect(out).toContain('| user | string | да | a \\| b \\*c\\* |');
    expect(out).toContain('```json\n{"token":"x"}\n```');
    expect(out).toContain('**Ответ 401**\n\nНеверный пароль');
  });

  it('FR-105: paragraphs and line breaks survive, the sides and their responsibility are named', () => {
    const out = run([LOGIN], { e_login: [TOKEN] });

    expect(out).toContain('- Web App (инициатор)\n- Auth Service (поставщик)');
    expect(out).toContain('Первая строка\\\nвторая строка\n\nНовый абзац');
    expect(out).toContain('**Ответственность: Web App (инициатор)**\n\nНе хранит пароль');
  });

  it('S-17.3 and S-17.4: the fence is longer than the backticks of the example; a non-JSON example has no label', () => {
    const out = run([LOGIN], {
      e_login: [
        { id: 'c1', form: 'http', method: 'GET', path: '/a', example: 'x\n```\ny' },
        { id: 'c2', form: 'http', method: 'GET', path: '/b', example: '<login user="a"/>' },
      ],
    });

    expect(out).toContain('````\nx\n```\ny\n````');
    expect(out).toContain('```\n<login user="a"/>\n```');
  });

  it('a pipe in a user text never adds a column to a row', () => {
    const out = run([LOGIN], {
      e_login: [
        {
          id: 'c1',
          form: 'http',
          method: 'GET',
          path: '/a',
          query: [{ id: 'f', name: 'a|b', type: 'x|y', description: 'p | q\nr' }],
        },
      ],
    });
    const row = out.split('\n').find((line) => line.startsWith('| a'))!;

    expect(row.replace(/\\\|/g, '').split('|').length).toBe(6);
    expect(row).toContain('p \\| q<br>r');
  });

  it('S-17.8: marks for another form and for an empty required part', () => {
    const grpcEdge = createEdge('e_g', 'grpc', { from: 'n_web', to: 'n_auth' });
    const out = run([grpcEdge], {
      e_g: [
        { id: 'c1', form: 'http', method: 'GET', path: '/a' },
        { id: 'c2', form: 'grpc', service: 'Auth', method: '', call: 'unary' },
      ],
    });

    expect(out).toContain('#### GET /a (форма HTTP)');
    expect(out).toContain('#### Auth (не заполнен)');
    expect(out).not.toContain('#### GET /a (форма HTTP) (не заполнен)');
  });

  it('an unknown form is a heading with a mark and nothing else', () => {
    const out = run([LOGIN], { e_login: [{ id: 'c1', form: 'soap', title: 'Старый' }] });

    expect(out).toContain('#### Старый (незнакомая форма)');
  });

  it('S-17.2/FR-89: no contracts or only orphans give no section', () => {
    expect(renderer.render(blankSchema({ nodes: NODES, edges: [LOGIN] }), doc({}), NAMES)).toEqual(
      [],
    );
    expect(
      renderer.render(
        blankSchema({ nodes: NODES, edges: [LOGIN] }),
        doc({ e_gone: [TOKEN] }),
        NAMES,
      ),
    ).toEqual([]);
    expect(run([LOGIN], { e_gone: [TOKEN], e_login: [] })).toBe('');
  });

  it('S-17.5: sub-sections follow the order of the edges of the schema, not of the records', () => {
    const second = createEdge('e_2', 'http', { from: 'n_auth', to: 'n_web' });
    const body = (id: string) => [{ id, form: 'http', method: 'GET', path: `/${id}` }];
    const out = run([LOGIN, second], { e_2: body('b'), e_login: body('a') });

    expect(out.indexOf('Web App → Auth Service')).toBeLessThan(
      out.indexOf('Auth Service → Web App'),
    );
  });

  /** The forms no other test of this block draws, each with its parts filled. */
  function renderRestForms() {
    return run(
      [
        createEdge('e_ws', 'websocket', { from: 'n_web', to: 'n_auth' }),
        createEdge('e_db', 'database', { from: 'n_web', to: 'n_auth' }),
        createEdge('e_gen', 'custom', { from: 'n_web', to: 'n_auth' }),
        createEdge('e_rpc', 'grpc', { from: 'n_web', to: 'n_auth' }),
      ],
      {
        e_ws: [
          {
            id: 'w',
            form: 'websocket',
            path: '/ws',
            message: {
              name: 'ping',
              direction: 'forward',
              fields: [{ id: 'f', name: 'n', type: 'int' }],
            },
            replies: [{ id: 'r', name: 'pong', direction: 'backward', when: 'сразу' }],
            errors: [{ id: 'x', code: '4001', description: 'bad' }],
          },
        ],
        e_db: [
          {
            id: 'd',
            form: 'data',
            operation: 'read',
            object: 'users',
            conditionText: 'по id',
            consistency: 'сильная',
          },
        ],
        e_gen: [{ id: 'g', form: 'generic', operation: 'op', inputExample: 'in', output: [] }],
        e_rpc: [
          {
            id: 'p',
            form: 'grpc',
            service: 'S',
            method: 'M',
            call: 'unary',
            request: { message: 'Req', fields: [{ id: 'f', name: 'a', type: 'int' }] },
            errors: [{ id: 'e', status: 'NOT_FOUND', description: 'нет' }],
          },
        ],
      },
    );
  }

  it('the six forms render every filled part and no empty heading', () => {
    const out = renderRestForms();

    expect(out).toContain('`ping` — Web App → Auth Service');
    expect(out).toContain('`pong` — Auth Service → Web App');
    expect(out).toContain('**Когда приходит**\n\nсразу');
    expect(out).toContain('| 4001 | bad |');
    expect(out).toContain('**Согласованность**\n\nсильная');
    expect(out).toContain('**Пример входа**\n\n```\nin\n```');
    expect(out).not.toContain('**Выход**');
    expect(out).toContain('| NOT\\_FOUND | нет |');
    expect(out).toContain('`Req`');
  });

  it('two renders of one model give the same bytes', () => {
    const edges = { e_login: [TOKEN] };

    expect(run([LOGIN], edges)).toBe(run([LOGIN], edges));
  });
});

describe('queues (FR-106)', () => {
  const publisher = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    form: 'async',
    name: 'OrderCreated',
    channel: 'orders',
    direction: 'forward',
    payload: [{ id: 'f', name: 'orderId', type: 'string', required: true }],
    ...extra,
  });
  const reader = (id: string, extra: Record<string, unknown> = {}) =>
    publisher(id, { direction: 'forward', ...extra });
  const EDGES = [
    createEdge('e_o', 'async', { from: 'n_order', to: 'n_q' }),
    createEdge('e_i', 'async', { from: 'n_inv', to: 'n_q' }),
    createEdge('e_b', 'async', { from: 'n_q', to: 'n_bill' }),
    createEdge('e_a', 'async', { from: 'n_q', to: 'n_ana' }),
    createEdge('e_u', 'async', { from: 'n_q', to: 'n_aud' }),
  ];
  const DOC = {
    e_o: [publisher('a')],
    e_i: [publisher('b')],
    e_b: [reader('c', { direction: 'forward' })],
    e_a: [reader('d')],
    e_u: [reader('e', { responsibility: { to: 'Пишет журнал' } })],
  };

  it('S-17.5: a message is described once with all five names; edges link to it', () => {
    const out = run(EDGES, DOC);

    expect(out.match(/#### <a id="msg-n_q-a"><\/a>/g)).toHaveLength(1);
    expect(out).toContain('### Очередь Orders Queue');
    expect(out).toContain('#### <a id="msg-n_q-a"></a>OrderCreated @ orders');
    expect(out).toContain('**Публикуют:** Order Service, Inventory');
    expect(out).toContain('**Читают:** Billing, Analytics, Audit');
    expect(out.match(/orderId/g)).toHaveLength(1);
    expect(out).toContain('- публикует [`OrderCreated` @ `orders`](#msg-n_q-a)');
    expect(out).toContain('- читает [`OrderCreated` @ `orders`](#msg-n_q-a)');
    expect(out).toContain('**Ответственность: Audit (читает)**\n\nПишет журнал');
  });

  it('a key with other content is a separate group with a mark and its own anchor', () => {
    const out = run(EDGES, { ...DOC, e_i: [publisher('b', { payload: [] })] });

    expect(out).toContain(
      'msg-n_q-a"></a>OrderCreated @ orders (то же имя и канал, другое содержимое)',
    );
    expect(out).toContain(
      'msg-n_q-b"></a>OrderCreated @ orders (то же имя и канал, другое содержимое)',
    );
    expect(out).toContain('(#msg-n_q-b)');
  });

  it('a message without a name is a group of its own, marked incomplete, and not merged', () => {
    const out = run(EDGES, {
      e_o: [publisher('a', { name: '' })],
      e_i: [publisher('b', { name: '  ' })],
    });

    expect(out).toContain('(#msg-n_q-a)');
    expect(out).toContain('(#msg-n_q-b)');
    expect(out).toContain('Сообщение без имени](#msg-n_q-a) (не заполнен)');
    expect(out.match(/<a id="msg-n_q-[ab]"><\/a>/g)).toHaveLength(2);
  });

  it('a queue without messages has no sub-section, a queue edge to a non-queue keeps normal contracts', () => {
    const out = run(EDGES, { e_o: [{ id: 'h', form: 'http', method: 'GET', path: '/x' }] });

    expect(out).not.toContain('### Очередь');
    expect(out).toContain('#### GET /x (форма HTTP)');
  });

  it('queue sub-sections follow the order of the nodes of the schema', () => {
    const queue = createNode('n_q2', 'queue', 'Alpha Queue');
    const queueEdge = createEdge('e_q2', 'async', { from: 'n_order', to: 'n_q2' });
    const out = run([...EDGES, queueEdge], { ...DOC, e_q2: [publisher('z', { name: 'Other' })] }, [
      queue,
    ]);

    expect(out.indexOf('### Очередь Orders Queue')).toBeLessThan(
      out.indexOf('### Очередь Alpha Queue'),
    );
  });

  it('a hostile node id stays inside the anchor attribute', () => {
    const queue = createNode('q"><x', 'queue', 'Weird');
    const edge = createEdge('e_w', 'async', { from: 'n_order', to: 'q"><x' });
    const out = run([edge], { e_w: [publisher('a')] }, [queue]);

    expect(out).not.toContain('"><x');
    expect(out).toMatch(/<a id="msg-q\.22\..*-a"><\/a>/);
  });

  const anchors = (out: string): string[] =>
    [...out.matchAll(/<a id="(msg-[^"]*)"><\/a>/g)].map((match) => match[1]!);

  it('SSD-533: the anchor of a group does not move when other groups of the queue merge, split or appear', () => {
    const other = (id: string, name: string, extra: Record<string, unknown> = {}) =>
      publisher(id, { name, ...extra });
    const allEdges = [...EDGES, createEdge('e_x', 'async', { from: 'n_order', to: 'n_q' })];
    const before = run(allEdges, { e_o: [publisher('a')], e_x: [other('x1', 'Zzz')] });

    expect(anchors(before)).toEqual(['msg-n_q-a', 'msg-n_q-x1']);
    // 'OrderCreated' on e_i with other content: a new group of the same key; 'Aaa' appears before in the sort order
    const split = run(allEdges, {
      e_o: [publisher('a')],
      e_i: [publisher('b', { payload: [] })],
      e_x: [other('x1', 'Zzz'), other('y1', 'Aaa')],
    });

    expect(anchors(split)).toEqual(
      expect.arrayContaining(['msg-n_q-a', 'msg-n_q-x1', 'msg-n_q-b', 'msg-n_q-y1']),
    );
    // the split group merges back with the first one: the others stay
    const merged = run(allEdges, {
      e_o: [publisher('a')],
      e_i: [publisher('b')],
      e_x: [other('x1', 'Zzz')],
    });

    expect(anchors(merged)).toEqual(['msg-n_q-a', 'msg-n_q-x1']);
    expect(merged).toContain('Публикуют:** Order Service, Inventory');
  });

  it('SSD-533: anchors are unique in the document and every link leads to the anchor of its group', () => {
    const queue = createNode('n_q2', 'queue', 'Alpha Queue');
    const queueEdge = createEdge('e_q2', 'async', { from: 'n_order', to: 'n_q2' });
    const out = run(
      [...EDGES, queueEdge],
      {
        ...DOC,
        e_i: [publisher('b', { payload: [] })],
        e_q2: [publisher('a2'), publisher('q2n', { name: '' })],
      },
      [queue],
    );
    const ids = anchors(out);

    expect(ids.length).toBeGreaterThanOrEqual(4);
    expect(new Set(ids).size).toBe(ids.length);
    const links = [...out.matchAll(/\]\(#(msg-[^)]*)\)/g)].map((match) => match[1]!);

    expect(links.length).toBeGreaterThan(0);

    for (const link of links) {
      expect(ids).toContain(link);
    }

    expect(out).toContain('[`OrderCreated` @ `orders`](#msg-n_q2-a2)');
  });

  it('SSD-533: an unnamed message is titled by the label in the subsection and in the link; the channel is a line', () => {
    const out = run(EDGES, { e_o: [publisher('a', { name: '' })] });

    expect(out).toContain('#### <a id="msg-n_q-a"></a>Сообщение без имени (не заполнен)');
    expect(out).toContain('- публикует [Сообщение без имени](#msg-n_q-a) (не заполнен)');
    expect(out).toContain('**Подпись:** `@ orders`');
  });

  it('SSD-533: no contracts, no anchors', () => {
    expect(run(EDGES, {})).toBe('');
  });

  it('SSD-533: an anchor that repeats (ids joined through a hyphen) gets -2; every link leads to its own heading', () => {
    const firstQueue = createNode('a-b', 'queue', 'QA');
    const secondQueue = createNode('a', 'queue', 'QB');
    const out = run(
      [
        createEdge('e_1', 'async', { from: 'n_order', to: 'a-b' }),
        createEdge('e_2', 'async', { from: 'n_order', to: 'a' }),
      ],
      { e_1: [publisher('c', { name: 'One' })], e_2: [publisher('b-c', { name: 'Two' })] },
      [firstQueue, secondQueue],
    );

    expect(anchors(out)).toEqual(['msg-a-b-c', 'msg-a-b-c-2']);
    expect(out).toContain('[`One` @ `orders`](#msg-a-b-c)');
    expect(out).toContain('[`Two` @ `orders`](#msg-a-b-c-2)');
    expect(out).toContain('<a id="msg-a-b-c"></a>One @ orders');
    expect(out).toContain('<a id="msg-a-b-c-2"></a>Two @ orders');
  });

  it('SSD-533: a duplicate contract id on two edges of one queue gives distinct anchors in document order', () => {
    const out = run(EDGES, {
      e_o: [publisher('d', { name: 'One' })],
      e_i: [publisher('d', { name: 'Two' })],
    });

    expect(anchors(out)).toEqual(['msg-n_q-d', 'msg-n_q-d-2']);
    expect(out).toContain('[`One` @ `orders`](#msg-n_q-d)');
    expect(out).toContain('[`Two` @ `orders`](#msg-n_q-d-2)');
    expect(out).toContain('<a id="msg-n_q-d-2"></a>Two @ orders');
  });

  it('SSD-533: without collisions the anchors have no suffix', () => {
    expect(anchors(run(EDGES, DOC))).toEqual(['msg-n_q-a']);
  });
});

describe('SSD-718: a contract id that repeats on one edge', () => {
  const OUT = createEdge('e_o', 'async', { from: 'n_order', to: 'n_q' });
  const message = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
    id,
    form: 'async',
    name,
    channel: 'orders',
    direction: 'forward',
    payload: [{ id: 'f', name: `field${name}`, type: 'string' }],
    ...extra,
  });

  it('x, y, x: each message has its own heading and content, each link leads to it', () => {
    const out = run([OUT], {
      e_o: [message('x', 'One'), message('y', 'Two'), message('x', 'Three')],
    });
    const sections = out.split('#### <a id="').slice(1);

    expect(sections).toHaveLength(3);
    const ids = sections.map((section) => section.slice(0, section.indexOf('"')));

    expect(new Set(ids).size).toBe(3);

    for (const name of ['One', 'Two', 'Three']) {
      const own = sections.filter((section) => section.includes(`</a>${name} @ orders`));

      expect(own).toHaveLength(1);
      expect(own[0]).toContain(`field${name}`);
      expect(own[0]!.match(/field[A-Z]/g)).toHaveLength(1);
      const id = own[0]!.slice(0, own[0]!.indexOf('"'));

      expect(out).toContain(`- публикует [\`${name}\` @ \`orders\`](#${id})`);
    }
  });

  it('a contract of another form with the id of a queue message is shown as itself', () => {
    const http = (path: string) => ({ id: 'x', form: 'http', method: 'GET', path });
    const out = run([OUT], { e_o: [http('/before'), message('x', 'One'), http('/after')] });

    expect(out).toContain('#### GET /before (форма HTTP)');
    expect(out).toContain('#### GET /after (форма HTTP)');
    expect(out.match(/\]\(#msg-/g)).toHaveLength(1);
  });

  it('copies of one group with one id keep their own roles', () => {
    const out = run([OUT], {
      e_o: [message('x', 'One'), message('x', 'One', { direction: 'backward' })],
    });

    expect(out.match(/<a id="msg-/g)).toHaveLength(1);
    expect(out).toContain(
      '- публикует [`One` @ `orders`](#msg-n_q-x)\n- читает [`One` @ `orders`](#msg-n_q-x)',
    );
  });
});

describe('error keys of the form (SSD-803)', () => {
  const render = (contract: Record<string, unknown>) =>
    run([LOGIN], { e_login: [{ id: 'c', ...contract }] });
  const CODE_FORMS = {
    data: { form: 'data', operation: 'read', object: 'users' },
    async: { form: 'async', name: 'Created', channel: 'orders', direction: 'forward' },
    websocket: { form: 'websocket', message: { name: 'ping', direction: 'forward' } },
    generic: { form: 'generic', operation: 'op' },
  };
  const GRPC = { form: 'grpc', service: 'S', method: 'M', call: 'unary' };
  const FOREIGN = ['404', 404, null, { a: 1 }, ['NOT_FOUND'], true];

  for (const [form, base] of Object.entries(CODE_FORMS)) {
    it(`${form}: a status of any value is not read`, () => {
      const row = { id: 'e1', description: 'нет' };
      const plain = render({ ...base, errors: [row] });

      expect(plain).toContain('\n|  | нет |');

      for (const status of FOREIGN) {
        expect(render({ ...base, errors: [{ ...row, status }] })).toBe(plain);
      }
    });

    it(`${form}: the own code is printed, a blank one is not replaced by status`, () => {
      const out = (code: string) =>
        render({ ...base, errors: [{ id: 'e1', code, status: '404', description: 'велик' }] });

      expect(out('E_SIZE')).toContain('\n| E\\_SIZE | велик |');
      expect(out('E_SIZE')).not.toContain('404');

      for (const blank of ['', '  ']) {
        expect(out(blank)).toContain('\n|  | велик |');
      }
    });

    it(`${form}: a row with nothing but a status is not listed`, () => {
      const only = { id: 'e1', status: '404' };

      expect(render({ ...base, errors: [only] })).toBe(render(base));
      const two = render({ ...base, errors: [only, { id: 'e2', code: 'DLQ' }] });

      expect(two).toContain('| --- | --- |\n| DLQ |  |');
    });
  }

  it('grpc: the status is printed, a code of any value is not read', () => {
    const row = { id: 'e1', status: 'ABORTED', description: 'сбой' };
    const plain = render({ ...GRPC, errors: [row] });

    expect(plain).toContain('| Статус | Описание |\n| --- | --- |\n| ABORTED | сбой |');

    for (const code of ['5', 5, '', null, { a: 1 }]) {
      expect(render({ ...GRPC, errors: [{ ...row, code }] })).toBe(plain);
    }
  });

  it('websocket: `when` of the first message is not read, `when` of a reply is printed', () => {
    const webSocket = (extra: Record<string, unknown>) =>
      render({
        form: 'websocket',
        message: { name: 'ping', direction: 'forward', ...extra },
        replies: [{ id: 'r', name: 'pong', direction: 'backward', when: 'сразу' }],
      });
    const plain = webSocket({});

    expect(plain.match(/\*\*Когда приходит\*\*/g)).toHaveLength(1);
    expect(plain).toContain('**Когда приходит**\n\nсразу');

    for (const when of ['потом', 5, null, { a: 1 }]) {
      expect(webSocket({ when })).toBe(plain);
    }
  });
});

describe('a contract the app cannot read (SSD-806)', () => {
  const LINK = createEdge('e_login', 'http', { from: 'n_web', to: 'n_auth' });
  const RESPONSE = { from: 'Не хранит пароль', to: 'Ограничивает попытки' };
  const contractsBlocks = (out: string) => out.slice(out.indexOf('####'));
  const one = (raw: unknown) => contractsBlocks(run([LINK], { e_login: [raw] }));
  const soap = (extra: Record<string, unknown>) => ({
    id: 'c1',
    form: 'soap',
    title: 'Старый вход',
    wsdl: 'x.wsdl',
    ...extra,
  });
  const HEAD = '#### Старый вход (незнакомая форма)';

  it('FR-1, FR-2: the description and the responsibility of each side, without roles', () => {
    const out = one(
      soap({ description: 'Вход *старый* | до 2027\n\nВторой', responsibility: RESPONSE }),
    );

    expect(out).toBe(
      [
        HEAD,
        '**Описание**',
        'Вход \\*старый\\* \\| до 2027',
        'Второй',
        '**Ответственность: Web App**',
        'Не хранит пароль',
        '**Ответственность: Auth Service**',
        'Ограничивает попытки',
      ].join('\n\n'),
    );
  });

  it('FR-3: a part of a wrong type is skipped alone', () => {
    for (const description of [404, true, null, [], { a: 1 }]) {
      expect(one(soap({ description, responsibility: { from: 5, to: 'Да' } }))).toBe(
        [HEAD, '**Ответственность: Auth Service**', 'Да'].join('\n\n'),
      );
    }

    for (const responsibility of ['текст', null, 5, ['a'], { from: { a: 1 }, to: '  ' }]) {
      expect(one(soap({ description: 'Есть', responsibility }))).toBe(
        [HEAD, '**Описание**', 'Есть'].join('\n\n'),
      );
    }
  });

  it('FR-3: a record that is not an object is a heading only', () => {
    for (const raw of [7, null, 'текст', true, [], [{ description: 'x' }]]) {
      expect(one(raw)).toBe('#### Новый контракт (незнакомая форма)');
    }
  });

  const PUBLISH_EDGE = createEdge('e_pub', 'async', { from: 'n_order', to: 'n_q' });
  const SUBSCRIBE_EDGE = createEdge('e_sub', 'async', { from: 'n_q', to: 'n_bill' });
  const message = (extra: Record<string, unknown>) => ({
    id: 'm1',
    form: 'async',
    name: 'OrderCreated',
    direction: 'forward',
    description: 'Заказ',
    ...extra,
  });
  const damaged = (extra: Record<string, unknown>) => message({ payload: 'не список', ...extra });

  it('FR-4: the description in the queue subsection, the responsibility under the line of the edge', () => {
    const out = run([PUBLISH_EDGE, SUBSCRIBE_EDGE], {
      e_pub: [damaged({ responsibility: { from: 'Шлёт', to: 'Хранит' } })],
      e_sub: [damaged({ id: 'm2', responsibility: { to: 'Читает всё' } })],
    });
    const link = '[Сообщение без имени](#msg-n_q-m1) (незнакомая форма)';

    expect(out).toContain(
      [
        `- публикует ${link}`,
        '**Ответственность: Order Service (публикует)**',
        'Шлёт',
        '**Ответственность: Orders Queue (очередь)**',
        'Хранит',
      ].join('\n\n'),
    );
    expect(out).toContain(
      [`- читает ${link}`, '**Ответственность: Billing (читает)**', 'Читает всё'].join('\n\n'),
    );
    expect(out.slice(out.indexOf('### Очередь'))).toBe(
      [
        '### Очередь Orders Queue',
        '#### <a id="msg-n_q-m1"></a>Новый контракт (незнакомая форма)',
        '**Публикуют:** Order Service',
        '**Читают:** Billing',
        '**Описание**',
        'Заказ',
      ].join('\n\n'),
    );
  });

  it('G-7: a damaged message without a known direction is printed on its edge, without a role', () => {
    const out = run([PUBLISH_EDGE], {
      e_pub: [damaged({ direction: 'up', responsibility: { from: 'Шлёт' } })],
    });

    expect(contractsBlocks(out)).toBe(
      [
        '#### Новый контракт (незнакомая форма)',
        '**Описание**',
        'Заказ',
        '**Ответственность: Order Service**',
        'Шлёт',
      ].join('\n\n'),
    );
  });

  it('FR-5: the queue subsection is built from the first copy that is read, wherever it stands', () => {
    const good = message({ payload: [{ id: 'f', name: 'orderId', type: 'string' }] });
    const bad = { ...good, id: 'm2', responsibility: { from: 5 } };

    for (const [first, second] of [
      [good, bad],
      [bad, good],
    ]) {
      const out = run([PUBLISH_EDGE, SUBSCRIBE_EDGE], { e_pub: [first], e_sub: [second] });
      const queue = out.slice(out.indexOf('### Очередь'));

      expect(queue).toContain('| orderId | string | нет |  |');
      expect(queue).not.toContain('незнакомая форма');
      expect(queue.match(/\*\*Описание\*\*/g)).toHaveLength(1);
    }
  });
});

describe('SSD-815: the side «to» of a Data contract is a storage', () => {
  const DATA = {
    id: 'd',
    form: 'data',
    operation: 'read',
    object: 'users',
    responsibility: { from: 'asks', to: 'keeps' },
  };

  it('in the list of the sides and in the responsibility', () => {
    const out = run([createEdge('e', 'data', { from: 'n_web', to: 'n_auth' })], { e: [DATA] });

    expect(out).toContain('- Auth Service (хранилище)');
    expect(out).toContain('Auth Service (хранилище)**');
    expect(out).not.toContain('поставщик');
  });

  it('the form decides, not the type of the edge', () => {
    const out = run([createEdge('e', 'data', { from: 'n_web', to: 'n_auth' })], { e: [TOKEN] });

    expect(out).toContain('- Auth Service (поставщик)');
    expect(out).not.toContain('хранилище');
  });
});
