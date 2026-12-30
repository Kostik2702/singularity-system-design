// @vitest-environment node
// A contract the app cannot read is exported with its description and responsibility. The text goes the way of the
// user: contracts file, `runExport` of the whole project, written spec. Expected blocks are written by hand, not by the
// renderer.
import { beforeAll, describe, expect, it } from 'vitest';
import type { MarkdownLabels } from '@/common/types/export/export-markdown';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { runExport } from '@/features/export/export-files';
import { initI18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { contractsFileOf, createProject, createSchema, saveSchema } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';

type Raw = Record<string, unknown>;
type Edges = Record<string, unknown[]>;

const LABELS: MarkdownLabels = {
  nodes: 'Узлы',
  edges: 'Связи',
  notes: 'Заметки',
  schemas: 'Схемы',
  fields: {},
};

function createNode(id: string, type: string, name: string) {
  return { id, type, name };
}

function createEdge(id: string, type: string, { from, to }: { from: string; to: string }) {
  return {
    id,
    type,
    from: { node: from },
    to: { node: to },
  };
}

const NODES = [
  createNode('web', 'client', 'Web App'),
  createNode('auth', 'service', 'Auth Service'),
  createNode('order', 'service', 'Order Service'),
  createNode('q', 'queue', 'События'),
  createNode('bill', 'service', 'Billing'),
];
const EDGES = [
  createEdge('login', 'http', { from: 'web', to: 'auth' }),
  createEdge('pub', 'async', { from: 'order', to: 'q' }),
  createEdge('sub', 'async', { from: 'q', to: 'bill' }),
];

beforeAll(() => initI18n('ru'));

/**
 * The contracts section of the exported spec, cut into blocks. The project has two schemas with the same contracts: the
 * open one lends its document, the other is read from disk, and their texts must be equal.
 */
async function exported(edges: Edges): Promise<string[]> {
  const storage = new MemoryStorage();
  let project = unwrap(await createProject(storage, { root: '/p', name: 'Shop' }));
  const schemas: SchemaFile[] = [];
  const texts: string[] = [];

  for (const name of ['Orders', 'Store']) {
    const added = unwrap(await createSchema({ adapter: storage, project }, name));
    const schema: SchemaFile = {
      ...added.schema,
      nodes: NODES,
      edges: EDGES.map((edge) => ({ ...edge, contractCount: edges[edge.id]?.length ?? 0 })),
      layout: {
        nodes: Object.fromEntries(NODES.map((node, i) => [node.id, { x: i * 200, y: 0 }])),
        edges: {},
      },
    };

    project = unwrap(await saveSchema({ adapter: storage, project: added.project }, schema));
    schemas.push(schema);
    texts.push(JSON.stringify({ formatVersion: 1, schemaId: schema.id, edges }));
  }

  for (const [i, entry] of project.manifest.schemas.entries()) {
    storage.putFile(`${project.dir}/${contractsFileOf(entry.file)}`, texts[i]!);
  }

  const written = await runExport({
    storage,
    project,
    schema: schemas[0]!,
    scope: 'wholeProject',
    format: 'markdown',
    folder: '/out',
    labels: LABELS,
    renderer: { png: async () => new Uint8Array(), svg: async () => '' },
    readContracts: async () => ({ ok: true, value: JSON.parse(texts[0]!) as ContractsFile }),
  });
  const [open, closed] = await Promise.all(
    written.slice(0, 2).map(async (path) => {
      const text = await storage.readText(path);

      return text.slice(text.indexOf('## Контракты')).trimEnd().split('\n\n');
    }),
  );

  expect(open![0]).toBe('## Контракты');
  expect(closed).toEqual(open);

  return open!;
}

/** The blocks after the heading that starts so, up to the next heading of the same level. */
function under(blocks: string[], heading: string): string[] {
  const level = `${heading.split(' ')[0]!} `;
  const at = blocks.findIndex((block) => block.startsWith(heading));

  expect(at, `no heading ${heading}`).toBeGreaterThanOrEqual(0);
  const rest = blocks.slice(at + 1);
  const end = rest.findIndex((block) => block.startsWith(level) || block.startsWith('### '));

  return end < 0 ? rest : rest.slice(0, end);
}

async function onLogin(...contracts: unknown[]) {
  return under(await exported({ login: contracts }), '### Web App');
}

function onPublish(blocks: string[]) {
  return under(blocks, '### Order Service');
}

function onSubscribe(blocks: string[]) {
  return under(blocks, '### События');
}

/** The queue subsection holds `####` headings, so it ends with the text. */
function onQueue(blocks: string[]) {
  return blocks.slice(blocks.indexOf('### Очередь События') + 1);
}

const RESPONSE = { from: 'Не хранит пароль', to: 'Ограничивает попытки' };
const RESPONSE_BLOCKS = [
  '**Ответственность: Web App**',
  'Не хранит пароль',
  '**Ответственность: Auth Service**',
  'Ограничивает попытки',
];
const HEAD = '#### Старый вход (незнакомая форма)';
const NEW = '#### Новый контракт (незнакомая форма)';

function soap(extra: Raw = {}): Raw {
  return {
    id: 'c1',
    form: 'soap',
    title: 'Старый вход',
    wsdl: 'x.wsdl',
    operations: ['login'],
    ...extra,
  };
}

function http(extra: Raw = {}): Raw {
  return {
    id: 'h1',
    form: 'http',
    title: 'Вход',
    method: 'POST',
    path: '/login',
    ...extra,
  };
}

describe('SSD-806: a contract of an edge', () => {
  it('S-1: an unknown form is exported with its description and responsibility', async () => {
    const blocks = await onLogin(
      soap({ description: 'Вход *старый* | до 2027\n\nВторой абзац', responsibility: RESPONSE }),
    );

    expect(blocks).toEqual([
      HEAD,
      '**Описание**',
      'Вход \\*старый\\* \\| до 2027',
      'Второй абзац',
      ...RESPONSE_BLOCKS,
    ]);
  });

  it.each<[string, Raw]>([
    ['the request body is a text', { body: 'текст' }],
    ['the code of a response is a text', { responses: [{ id: 'r', status: '200' }] }],
    ['the form is the number 5', { form: 5 }],
    ['there is no form', { form: undefined }],
  ])('S-2: a damaged known form: %s', async (_, damage) => {
    const parts = { description: 'Текст', responsibility: RESPONSE };
    const query = [{ id: 'f', name: 'page', type: 'int' }];
    const blocks = await onLogin(http({ ...parts, query, example: '{"a":1}', ...damage }));

    expect(blocks).toEqual([
      '#### Вход (незнакомая форма)',
      '**Описание**',
      'Текст',
      ...RESPONSE_BLOCKS,
    ]);
  });

  it.each<[string, string[]]>([
    ['# Заголовок', ['**Описание**', '\\# Заголовок']],
    ['1. пункт', ['**Описание**', '1\\. пункт']],
    ['<b>x</b>', ['**Описание**', '\\<b>x\\</b>']],
    ['a\r\nb', ['**Описание**', 'a\\\nb']],
    [' \n\n \t\n', []],
    ['', []],
  ])('S-3: the description %j is printed as in a known form', async (description, expected) => {
    const blocks = await onLogin(soap({ description }), http({ description }));
    const second = blocks.indexOf('#### Вход');

    expect(second).toBeGreaterThan(0);
    expect(blocks.slice(0, second)).toEqual([HEAD, ...expected]);
    const known = blocks.slice(second);
    const at = known.indexOf('**Описание**');

    expect(at < 0 ? [] : known.slice(at)).toEqual(expected);
  });

  it.each<[string, Raw, string[]]>([
    ['only Auth Service', { responsibility: { to: 'Да' } }, ['Auth Service']],
    ['Web App is blank', { responsibility: { from: '  ', to: 'Да' } }, ['Auth Service']],
    ['an empty object', { responsibility: {} }, []],
    ['no key', {}, []],
  ])('S-4: the responsibility of a side with a text: %s', async (_, extra, sides) => {
    const blocks = await onLogin(soap({ description: 'Есть', ...extra }));

    expect(blocks).toEqual([
      HEAD,
      '**Описание**',
      'Есть',
      ...sides.flatMap((side) => [`**Ответственность: ${side}**`, 'Да']),
    ]);
  });

  const TEXT = ['**Описание**', 'Есть'];
  const AUTH = RESPONSE_BLOCKS.slice(2);

  it.each<[string, Raw, string[]]>([
    ...[404, true, null, ['a'], { a: 1 }].map((description): [string, Raw, string[]] => [
      `description ${JSON.stringify(description)}`,
      { description },
      [HEAD, ...RESPONSE_BLOCKS],
    ]),
    ...['текст', null, 5, ['a', 'b']].map((responsibility): [string, Raw, string[]] => [
      `responsibility ${JSON.stringify(responsibility)}`,
      { responsibility },
      [HEAD, ...TEXT],
    ]),
    ['side 5', { responsibility: { ...RESPONSE, from: 5 } }, [HEAD, ...TEXT, ...AUTH]],
    ['side object', { responsibility: { ...RESPONSE, from: { a: 1 } } }, [HEAD, ...TEXT, ...AUTH]],
    ['title 5', { title: 5 }, [NEW, ...TEXT, ...RESPONSE_BLOCKS]],
  ])('S-5: a part of a wrong type is skipped alone: %s', async (_, extra, expected) => {
    const blocks = await onLogin(soap({ description: 'Есть', responsibility: RESPONSE, ...extra }));

    expect(blocks).toEqual(expected);
  });

  it.each([[7], [null], ['текст'], [true], [[]], [[{ description: 'x' }]]])(
    'S-6: the record %j is one heading, the neighbours are whole',
    async (record) => {
      const whole = (id: string, title: string) =>
        http({ id, title, description: `О ${title}`, responsibility: RESPONSE });
      const blocks = await onLogin(whole('a', 'Первый'), record, whole('b', 'Третий'));
      const printed = (title: string) => [
        `#### ${title}`,
        '**Подпись:** `POST /login`',
        '**Стороны**',
        '- Web App (инициатор)\n- Auth Service (поставщик)',
        '**Описание**',
        `О ${title}`,
        '**Ответственность: Web App (инициатор)**',
        'Не хранит пароль',
        '**Ответственность: Auth Service (поставщик)**',
        'Ограничивает попытки',
      ];

      expect(blocks).toEqual([...printed('Первый'), NEW, ...printed('Третий')]);
    },
  );

  it.each<[string, string]>([
    ['the form constructor', '{"form":"constructor"}'],
    ['the form toString', '{"form":"toString"}'],
    ['the form __proto__', '{"form":"__proto__"}'],
    ['a key constructor', '{"constructor":"чужой"}'],
    [
      'a key toString in the responsibility',
      `{"responsibility":${JSON.stringify({ ...RESPONSE, toString: 'чужой' })}}`,
    ],
  ])('S-7: %s changes nothing', async (_, extra) => {
    const special = JSON.parse(extra) as Raw;
    const contract = soap({ description: 'Есть', responsibility: RESPONSE, ...special });

    expect(await onLogin(contract)).toEqual([HEAD, ...TEXT, ...RESPONSE_BLOCKS]);
  });

  it('S-11: an unknown form without a description and a responsibility is one heading, as before', async () => {
    expect(await onLogin(soap())).toEqual([HEAD]);
  });
});

describe('SSD-806: a message of a queue', () => {
  const FIELD = { id: 'f', name: 'orderId', type: 'string', required: true };
  const TABLE = [
    '**Содержимое**',
    '| Поле | Тип | Обязательное | Описание |\n| --- | --- | --- | --- |\n| orderId | string | да |  |',
  ];
  const message = (extra: Raw = {}): Raw => ({
    id: 'm1',
    form: 'async',
    name: 'OrderCreated',
    title: 'Заказ создан',
    direction: 'forward',
    description: 'О заказе',
    payload: [FIELD],
    ...extra,
  });
  const LINK = '[Сообщение без имени](#msg-q-m1) (незнакомая форма)';
  const PEOPLE = ['**Публикуют:** Order Service', '**Читают:** Billing'];
  const ABOUT = ['**Описание**', 'О заказе'];
  const WHOLE = [
    '#### <a id="msg-q-m1"></a>Заказ создан',
    '**Подпись:** `OrderCreated`',
    ...PEOPLE,
    ...ABOUT,
    ...TABLE,
  ];
  const UNREAD = ['#### <a id="msg-q-m1"></a>Заказ создан (незнакомая форма)', ...PEOPLE, ...ABOUT];

  it('S-8: damaged on two edges: described once in the queue, the responsibility on its edge', async () => {
    const payload = 'поля';
    const blocks = await exported({
      pub: [message({ payload, responsibility: { from: 'Шлёт один раз' } })],
      sub: [message({ id: 'm2', payload, responsibility: { to: 'Не теряет' } })],
    });

    expect(onPublish(blocks)).toEqual([
      `- публикует ${LINK}`,
      '**Ответственность: Order Service (публикует)**',
      'Шлёт один раз',
    ]);
    expect(onSubscribe(blocks)).toEqual([
      `- читает ${LINK}`,
      '**Ответственность: Billing (читает)**',
      'Не теряет',
    ]);
    expect(onQueue(blocks)).toEqual(UNREAD);
  });

  it('S-9: one copy is damaged in the responsibility only', async () => {
    const blocks = await exported({
      pub: [message({ responsibility: { from: 'Шлёт один раз' } })],
      sub: [message({ id: 'm2', responsibility: { from: 'Хранит семь дней', to: 5 } })],
    });

    expect(onPublish(blocks)).toEqual([
      '- публикует [`OrderCreated`](#msg-q-m1)',
      '**Ответственность: Order Service (публикует)**',
      'Шлёт один раз',
    ]);
    expect(onSubscribe(blocks)).toEqual([
      `- читает ${LINK}`,
      '**Ответственность: События (очередь)**',
      'Хранит семь дней',
    ]);
    expect(onQueue(blocks)).toEqual(WHOLE);
  });

  it('S-10: the responsibility stands under its own message between whole neighbours', async () => {
    const blocks = await exported({
      pub: [
        message({ id: 'a', name: 'A' }),
        message({ id: 'b', name: 'B', payload: 'поля', responsibility: { from: 'За B' } }),
        message({ id: 'c', name: 'C' }),
      ],
    });

    expect(onPublish(blocks)).toEqual([
      '- публикует [`A`](#msg-q-a)\n- публикует [Сообщение без имени](#msg-q-b) (незнакомая форма)',
      '**Ответственность: Order Service (публикует)**',
      'За B',
      '- публикует [`C`](#msg-q-c)',
    ]);
  });

  const BAD = { responsibility: 5 };

  interface Damaged {
    first: Raw;
    second: Raw;
    expected: string[];
  }

  it.each<[string, Damaged]>([
    ['the first is damaged', { first: BAD, second: {}, expected: WHOLE }],
    ['the second is damaged', { first: {}, second: BAD, expected: WHOLE }],
    ['both are damaged', { first: BAD, second: BAD, expected: UNREAD }],
  ])('S-12: the queue is built from the whole copy: %s', async (_, { first, second, expected }) => {
    // the anchor is of the first copy (m1) whichever copy the message is described from
    for (const id of ['m2', 'm1']) {
      const blocks = await exported({ pub: [message(first)], sub: [message({ id, ...second })] });

      expect(onQueue(blocks)).toEqual(expected);
      const line = (raw: Raw) => (raw === BAD ? LINK : '[`OrderCreated`](#msg-q-m1)');

      expect(onPublish(blocks)).toEqual([`- публикует ${line(first)}`]);
      expect(onSubscribe(blocks)).toEqual([`- читает ${line(second)}`]);
    }
  });

  it('S-12: two copies of one id on one edge, the first is damaged', async () => {
    const blocks = await exported({ pub: [message(BAD), message()], sub: [message({ id: 'm2' })] });

    expect(onPublish(blocks)).toEqual([
      `- публикует ${LINK}\n- публикует [\`OrderCreated\`](#msg-q-m1)`,
    ]);
    expect(onQueue(blocks)).toEqual(WHOLE);
  });

  it('a damaged message with another content is a message of its own with its own anchor', async () => {
    const blocks = await exported({ pub: [message({ payload: 'поля' })], sub: [message()] });
    const conflict = '(то же имя и канал, другое содержимое)';

    expect(onPublish(blocks)).toEqual([`- публикует ${LINK}`]);
    expect(onSubscribe(blocks)).toEqual(['- читает [`OrderCreated`](#msg-q-m1-2)']);
    expect(onQueue(blocks)).toEqual([
      `#### <a id="msg-q-m1"></a>Заказ создан (незнакомая форма) ${conflict}`,
      PEOPLE[0],
      ...ABOUT,
      `#### <a id="msg-q-m1-2"></a>Заказ создан ${conflict}`,
      '**Подпись:** `OrderCreated`',
      PEOPLE[1],
      ...ABOUT,
      ...TABLE,
    ]);
  });

  it.each<[string, Raw]>([
    ['an unknown direction', { direction: 'up' }],
    ['no id', { id: undefined }],
  ])('G-7: %s: printed on the edge without a role', async (_, damage) => {
    const responsibility = { from: 'Шлёт', to: 'Хранит' };
    const blocks = await exported({ pub: [message({ responsibility, ...damage })] });

    expect(onPublish(blocks)).toEqual([
      '#### Заказ создан (незнакомая форма)',
      ...ABOUT,
      '**Ответственность: Order Service**',
      'Шлёт',
      '**Ответственность: События**',
      'Хранит',
    ]);
    expect(blocks).not.toContain('### Очередь События');
  });
});
