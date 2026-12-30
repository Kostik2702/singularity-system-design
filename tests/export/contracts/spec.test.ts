// @vitest-environment node
// The contracts section of the Markdown spec against reference texts written by hand from the requirements. Where they
// leave the layout open, the accepted one is marked "layout". Without contracts the bytes equal tests/fixtures/export.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { MarkdownLabels } from '@/common/types/export/export-markdown';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { blankSchema } from '@/model/fixtures';
import { exportSchemaMarkdown } from '@/export/markdown';
import { createContractsMarkdown } from '@/export/contracts';
import { RU_LABELS } from '@/export/contracts/labels.fixture';
import { mustParseSchema } from '@tests/format/support';

const here = path.dirname(fileURLToPath(import.meta.url));

function fixture(name: string) {
  return readFileSync(path.resolve(here, '../../fixtures/export', name), 'utf8');
}

const labels: MarkdownLabels = {
  nodes: 'Узлы',
  edges: 'Связи',
  notes: 'Заметки',
  schemas: 'Схемы',
  fields: { tech: 'Технология' },
};
const renderer = createContractsMarkdown(RU_LABELS);

function withContracts(schema: SchemaFile, doc: ContractsFile, chosenRenderer = renderer) {
  return exportSchemaMarkdown(schema, labels, { doc, renderer: chosenRenderer });
}

function docOf(schema: SchemaFile, edges: Record<string, unknown[]>) {
  return { formatVersion: 1, schemaId: schema.id, edges } as unknown as ContractsFile;
}

/**
 * The text without contracts with `section` put right before the notes heading: after the connections, before the
 * notes.
 */
function spliced(base: string, section: string): string {
  const at = base.indexOf('## Заметки');

  expect(at, 'control: the schema has notes').toBeGreaterThan(0);

  return `${base.slice(0, at)}${section}\n\n${base.slice(at)}`;
}

function node(id: string, name: string, type = 'service') {
  return { id, type, name };
}

interface EdgeEnds {
  from: string;
  to: string;
  name?: string;
}

function edge(id: string, type: string, { from, to, name }: EdgeEnds) {
  const built = { id, type, from: { node: from }, to: { node: to } };

  if (name === undefined) {
    return built;
  }

  return { ...built, name };
}

function at(ids: string[]) {
  return Object.fromEntries(ids.map((id, i) => [id, { x: i * 100, y: 0 }]));
}

function loginSchema(): SchemaFile {
  return blankSchema({
    name: 'Вход',
    nodes: [
      node('web', 'Web App'),
      node('auth', 'Auth Service'),
      { id: 'n1', type: 'note', name: 'Вопрос' },
    ],
    edges: [edge('e1', 'http', { from: 'web', to: 'auth', name: 'Вход' })],
    layout: { nodes: at(['web', 'auth', 'n1']), edges: {} },
  });
}

const tokenContract = {
  id: 'c1',
  form: 'http',
  title: 'Выдача токена',
  method: 'POST',
  path: '/oauth/token',
  description: 'Выдаёт токен.\n\nВторой абзац\nс переносом',
  responsibility: { from: 'Хранит токен' },
  body: [{ id: 'f1', name: 'login', type: 'string', required: true, description: 'a | b *c*' }],
  example: '<login user="a"/>',
  responses: [
    { id: 'r1', status: 200, example: '{"token":"t"}' },
    { id: 'r2', status: 401, description: 'Неверный пароль', example: 'x ``` y' },
  ],
};

const LOGIN_SECTION = [
  '## Контракты',
  '',
  '### Web App → Auth Service, HTTP: Вход.',
  '',
  '#### Выдача токена',
  '',
  '**Подпись:** `POST /oauth/token`',
  '',
  '**Стороны**',
  '',
  '- Web App (инициатор)',
  '- Auth Service (поставщик)',
  '',
  '**Описание**',
  '',
  'Выдаёт токен.',
  '',
  'Второй абзац\\',
  'с переносом',
  '',
  '**Ответственность: Web App (инициатор)**',
  '',
  'Хранит токен',
  '',
  '**Тело запроса**',
  '',
  '| Поле | Тип | Обязательное | Описание |',
  '| --- | --- | --- | --- |',
  '| login | string | да | a \\| b \\*c\\* |',
  '',
  '**Пример**',
  '',
  '```',
  '<login user="a"/>',
  '```',
  '',
  '**Ответы**',
  '',
  '**Ответ 200**',
  '',
  '**Пример**',
  '',
  '```json',
  '{"token":"t"}',
  '```',
  '',
  '**Ошибки**',
  '',
  '**Ответ 401**',
  '',
  'Неверный пароль',
  '',
  '**Пример**',
  '',
  '````',
  'x ``` y',
  '````',
].join('\n');

describe('XC1 reference: one HTTP contract (S-17.1, S-17.3, S-17.4, S-17.9, FR-104, FR-105)', () => {
  it('XC1.1 the whole text equals the hand-written reference placed between «Связи» and «Заметки»', () => {
    const schema = loginSchema();
    const base = exportSchemaMarkdown(schema, labels);

    expect(withContracts(schema, docOf(schema, { e1: [tokenContract] }))).toBe(
      spliced(base, LOGIN_SECTION),
    );
  });

  it('XC1.2 S-17.9: the field row has as many columns as the header', () => {
    const schema = loginSchema();
    const markdown = withContracts(schema, docOf(schema, { e1: [tokenContract] }));
    const columnCount = (line: string) => line.replace(/\\\|/g, '').split('|').length;
    const header = markdown.split('\n').find((line) => line.startsWith('| Поле'))!;
    const row = markdown.split('\n').find((line) => line.startsWith('| login'))!;

    expect(columnCount(row)).toBe(columnCount(header));
  });

  it('XC1.3 S-17.7: the labels are the ones passed in; method, path and status codes are never translated', () => {
    const schema = loginSchema();
    const en = createContractsMarkdown({
      ...RU_LABELS,
      section: 'Contracts',
      response: 'Response',
      signature: 'Signature',
    });
    const markdown = withContracts(schema, docOf(schema, { e1: [tokenContract] }), en);

    expect(markdown).toContain('\n## Contracts\n');
    expect(markdown).not.toContain('Контракты');
    expect(markdown).toContain('**Signature:** `POST /oauth/token`');
    expect(markdown).toContain('**Response 401**');
  });

  it('XC1.4 FR-110: the same model gives the same bytes, also with the edges of C in another key order', () => {
    const schema = loginSchema();

    schema.edges.push(edge('e2', 'http', { from: 'auth', to: 'web' }));
    const other = { id: 'c2', form: 'http', method: 'GET', path: '/back', title: 'Назад' };
    const first = withContracts(schema, docOf(schema, { e1: [tokenContract], e2: [other] }));
    const second = withContracts(schema, docOf(schema, { e2: [other], e1: [tokenContract] }));

    expect(second).toBe(first);
    // the subsections follow the order of the edges of the schema
    expect(first.indexOf('### Web App → Auth Service')).toBeLessThan(
      first.indexOf('### Auth Service → Web App'),
    );
  });
});

// ---- reference 2: a queue message is described once, with its marks

function queueSchema(): SchemaFile {
  return blankSchema({
    name: 'Заказы',
    nodes: [
      node('ord', 'Order Service'),
      node('inv', 'Inventory'),
      node('q', 'Orders Queue', 'queue'),
      node('bill', 'Billing'),
      node('an', 'Analytics'),
      { id: 'n1', type: 'note', name: 'Вопрос' },
    ],
    edges: [
      edge('p1', 'async', { from: 'ord', to: 'q' }),
      edge('p2', 'async', { from: 'inv', to: 'q' }),
      edge('r1', 'async', { from: 'q', to: 'bill' }),
      edge('r2', 'async', { from: 'q', to: 'an' }),
      edge('g1', 'grpc', { from: 'bill', to: 'an', name: 'Проверка' }),
    ],
    layout: { nodes: at(['ord', 'inv', 'q', 'bill', 'an', 'n1']), edges: {} },
  });
}

function message(id: string) {
  return {
    id,
    form: 'async',
    name: 'OrderCreated',
    channel: 'orders',
    direction: 'forward',
    payload: [
      {
        id: 'f_order' /* copies of one message share part ids (attach/join copy them) */,
        name: 'orderId',
        type: 'string',
        required: true,
      },
    ],
  };
}

const QUEUE_SECTION = [
  '## Контракты',
  '',
  '### Order Service → Orders Queue, Async.',
  '',
  '- публикует [`OrderCreated` @ `orders`](#msg-q-m1)',
  '',
  '### Inventory → Orders Queue, Async.',
  '',
  '- публикует [`OrderCreated` @ `orders`](#msg-q-m1)',
  '',
  '### Orders Queue → Billing, Async.',
  '',
  '- читает [`OrderCreated` @ `orders`](#msg-q-m1)',
  '',
  '### Orders Queue → Analytics, Async.',
  '',
  '- читает [`OrderCreated` @ `orders`](#msg-q-m1)',
  '',
  '### Billing → Analytics, gRPC: Проверка.',
  '',
  '#### Старый вход (форма HTTP)',
  '',
  '**Подпись:** `POST /login`',
  '',
  '**Стороны**',
  '',
  '- Billing (инициатор)',
  '- Analytics (поставщик)',
].join('\n');

describe('XC2 reference: a queue message and the marks (S-17.5, FR-106, S-15.4, S-17.8)', () => {
  const contracts = (schema: SchemaFile) =>
    docOf(schema, {
      p1: [message('m1')],
      p2: [message('m2')],
      r1: [message('m3')],
      r2: [message('m4')],
      g1: [{ id: 'h1', form: 'http', title: 'Старый вход', method: 'POST', path: '/login' }],
    });

  it('XC2.1 the edge subsections up to the queue subsection equal the hand-written reference', () => {
    const schema = queueSchema();
    const markdown = withContracts(schema, contracts(schema));
    const start = markdown.indexOf('## Контракты');
    const end = markdown.indexOf('### Очередь');

    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    expect(markdown.slice(start, end)).toBe(`${QUEUE_SECTION}\n\n`);
  });

  it('XC2.2 S-17.5: «Очередь Orders Queue» describes the message once, with all publishers and readers, the anchor the edges link to', () => {
    const schema = queueSchema();
    const markdown = withContracts(schema, contracts(schema));
    const queue = markdown.slice(
      markdown.indexOf('### Очередь Orders Queue'),
      markdown.indexOf('## Заметки'),
    );

    expect(queue.match(/^#### /gm)).toHaveLength(1);
    expect(queue).toContain('#### <a id="msg-q-m1"></a>OrderCreated @ orders\n');
    expect(queue).toContain('**Публикуют:** Order Service, Inventory\n');
    expect(queue).toContain('**Читают:** Billing, Analytics\n');
    // the content once: the payload table appears in the whole text exactly once
    expect(markdown.match(/\| orderId \| string \| да \|/g)).toHaveLength(1);
  });

  it('XC2.3 S-17.8: a gRPC contract with an empty method is «(не заполнен)»; the marks are not warnings (FR-107)', () => {
    const schema = queueSchema();
    const doc = contracts(schema);

    (doc.edges as Record<string, unknown[]>).g1!.push({
      id: 'g',
      form: 'grpc',
      title: 'Пинг',
      service: 'Health',
      method: '',
      call: 'unary',
    });
    const markdown = withContracts(schema, doc);

    expect(markdown).toContain('\n#### Пинг (не заполнен)\n');
    expect(markdown).toContain('\n#### Старый вход (форма HTTP)\n');
    expect(markdown).not.toMatch(/#### Пинг \(форма/);
  });
});

// ---- the anchor of a queue message is msg-<queue id>-<contract id of the first copy of the group in the order of the
// edges of the schema>: stable, unique in the document, and the link and the title agree

function anchorsOf(markdown: string) {
  return [...markdown.matchAll(/<a id="([^"]+)"><\/a>/g)].map((match) => match[1]!);
}

function linksOf(markdown: string) {
  return [...markdown.matchAll(/\]\(#([^)]+)\)/g)].map((match) => match[1]!);
}

function asyncMessage(id: string, name: string, channel = 'orders') {
  return {
    id,
    form: 'async',
    name,
    channel,
    direction: 'forward',
    payload: [],
  };
}

function schemaWithQueues(edges: ReturnType<typeof edge>[], queues = ['q']) {
  return blankSchema({
    name: 'Q',
    nodes: [
      ...queues.map((queue) => node(queue, `Queue ${queue}`, 'queue')),
      node('a', 'A'),
      node('b', 'B'),
      { id: 'n1', type: 'note', name: 'Вопрос' },
    ],
    edges,
    layout: { nodes: at([...queues, 'a', 'b', 'n1']), edges: {} },
  });
}

/** the line of the queue section under which the anchor of the group `name` stands */
function anchorOfGroup(markdown: string, title: string): string | undefined {
  return new RegExp(`<a id="([^"]+)"></a>${title}\n`).exec(markdown)?.[1];
}

/** Two queues whose names and contract ids join to the same anchors, one contract id repeated in a queue. */
function clashingAnchorsMarkdown() {
  const schema = blankSchema({
    name: 'Q',
    nodes: [
      node('a', 'Queue a', 'queue'),
      node('a-b', 'Queue ab', 'queue'),
      node('s', 'S'),
      { id: 'n1', type: 'note', name: 'Вопрос' },
    ],
    edges: [
      edge('e1', 'async', { from: 's', to: 'a' }),
      edge('e2', 'async', { from: 's', to: 'a' }),
      edge('e3', 'async', { from: 's', to: 'a-b' }),
      edge('e4', 'async', { from: 's', to: 'a-b' }),
      edge('e5', 'async', { from: 's', to: 'a-b' }),
    ],
    layout: { nodes: at(['a', 'a-b', 's', 'n1']), edges: {} },
  });
  const markdown = withContracts(
    schema,
    docOf(schema, {
      e1: [asyncMessage('b-c', 'One')],
      e2: [asyncMessage('dup', 'Two')],
      e3: [asyncMessage('c', 'Three')],
      e4: [asyncMessage('dup', 'Four')],
      e5: [asyncMessage('dup', 'Five')],
    }),
  );

  return markdown;
}

describe('XC4 SSD-533: stable and unique anchors of queue messages', () => {
  it('XC4.1 the anchor of a group does not move when OTHER groups of the queue merge, split or appear', () => {
    const base = [
      edge('p1', 'async', { from: 'a', to: 'q' }),
      edge('p2', 'async', { from: 'b', to: 'q' }),
    ];
    const run = (edges: ReturnType<typeof edge>[], recs: Record<string, unknown[]>) => {
      const schema = schemaWithQueues(edges);

      return withContracts(schema, docOf(schema, recs));
    };

    const alone = run(base, {
      p1: [asyncMessage('mA', 'Alpha')],
      p2: [asyncMessage('mB', 'Beta')],
    });

    expect(anchorOfGroup(alone, 'Alpha @ orders')).toBe('msg-q-mA');
    expect(anchorOfGroup(alone, 'Beta @ orders')).toBe('msg-q-mB');
    // another group appears BEFORE Alpha in the order of the edges: Alpha keeps its anchor
    const added = run([edge('p0', 'async', { from: 'b', to: 'q' }), ...base], {
      p0: [asyncMessage('mNew', 'Gamma')],
      p1: [asyncMessage('mA', 'Alpha')],
      p2: [asyncMessage('mB', 'Beta')],
    });

    expect(anchorOfGroup(added, 'Alpha @ orders')).toBe('msg-q-mA');
    expect(anchorOfGroup(added, 'Gamma @ orders')).toBe('msg-q-mNew');
    // Beta merges into Gamma (the same name and channel): Alpha is untouched, the merged group keeps the first copy
    const merged = run([edge('p0', 'async', { from: 'b', to: 'q' }), ...base], {
      p0: [asyncMessage('mNew', 'Gamma')],
      p1: [asyncMessage('mA', 'Alpha')],
      p2: [asyncMessage('mB', 'Gamma')],
    });

    expect(anchorOfGroup(merged, 'Alpha @ orders')).toBe('msg-q-mA');
    expect(anchorsOf(merged).sort()).toEqual(['msg-q-mA', 'msg-q-mNew']);
    // the merged group splits again (control for the merge above: the anchors are back)
    expect(anchorOfGroup(added, 'Beta @ orders')).toBe('msg-q-mB');
  });

  it('XC4.2 the anchor is the contract id of the FIRST copy in the order of the edges of the schema, not of the records', () => {
    const edges = [
      edge('p1', 'async', { from: 'a', to: 'q' }),
      edge('p2', 'async', { from: 'b', to: 'q' }),
    ];
    const schema = schemaWithQueues(edges);
    // the same name on both edges; the records of C are written p2-first, the schema order wins
    const markdown = withContracts(
      schema,
      docOf(schema, { p2: [asyncMessage('second', 'Same')], p1: [asyncMessage('first', 'Same')] }),
    );

    expect(anchorsOf(markdown)).toEqual(['msg-q-first']);
  });

  it('XC4.3 a clash is resolved in the order of the document: the first anchor is plain, the next -2, -3; every link leads to its own group', () => {
    const markdown = clashingAnchorsMarkdown();

    expect(anchorOfGroup(markdown, 'One @ orders')).toBe('msg-a-b-c');
    expect(anchorOfGroup(markdown, 'Three @ orders')).toBe('msg-a-b-c-2');
    expect(anchorOfGroup(markdown, 'Two @ orders')).toBe('msg-a-dup');
    // the queue «a-b»: «dup» clashes with nothing of the queue «a» (another prefix); Four and Five clash with each
    // other: the group that stands FIRST in the document has the plain anchor, the next one -2
    const four = anchorOfGroup(markdown, 'Four @ orders')!;
    const five = anchorOfGroup(markdown, 'Five @ orders')!;
    const [first, next] =
      markdown.indexOf(`id="${four}"`) < markdown.indexOf(`id="${five}"`)
        ? [four, five]
        : [five, four];

    expect(first).toBe('msg-a-b-dup');
    expect(next).toBe('msg-a-b-dup-2');
    const ids = anchorsOf(markdown);

    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(5);
    // each link points at an anchor of the document and the five links are the five different anchors
    expect(new Set(linksOf(markdown))).toEqual(new Set(ids));
    // the link of an edge leads to the group of ITS record
    const sect = (edgeTitle: string) =>
      markdown.slice(
        markdown.indexOf(`### ${edgeTitle}`),
        markdown.indexOf('### ', markdown.indexOf(`### ${edgeTitle}`) + 4),
      );

    expect(sect('S → Queue ab, Async.')).toContain('(#msg-a-b-c-2)');
  });

  it('XC4.4 an unnamed message: the title is «Сообщение без имени» + the mark, the link on the edge says the same; the channel is a signature line', () => {
    for (const name of ['', '   ']) {
      const schema = schemaWithQueues([
        edge('p1', 'async', { from: 'a', to: 'q' }),
        edge('r1', 'async', { from: 'q', to: 'b' }),
      ]);
      const markdown = withContracts(
        schema,
        docOf(schema, {
          p1: [asyncMessage('m1', name, 'orders')],
          r1: [asyncMessage('m2', name, 'orders')],
        }),
      );
      const titles = [...markdown.matchAll(/#### <a id="([^"]+)"><\/a>(.*)\n/g)];

      expect(titles.length, `control: groups exist (name ${JSON.stringify(name)})`).toBeGreaterThan(
        0,
      );
      const links = [...markdown.matchAll(/\[([^\]]*)\]\(#([^)]+)\)/g)];

      expect(links.length).toBe(2);

      for (const title of titles) {
        // the title is the label plus the mark: an empty name is marked as not filled
        expect(title[2]).toBe('Сообщение без имени (не заполнен)');
      }

      for (const match of links) {
        expect(match[1]).toBe('Сообщение без имени');
        expect(
          titles.some((title) => title[1] === match[2] && title[2]!.startsWith(match[1]!)),
        ).toBe(true);
      }

      expect(markdown).toContain('**Подпись:** `@ orders`');
    }
  });
});

// ---- without contracts the bytes are those of version 0.1.0

describe('XC3 S-17.2: no contracts -> the 0.1.0 text byte for byte', () => {
  const chat = () => mustParseSchema(fixture('chat.schema.json'));
  const expected = () => fixture('chat.expected.md.txt');

  it('XC3.1 without the contracts argument', () => {
    expect(exportSchemaMarkdown(chat(), labels)).toBe(expected());
  });

  it('XC3.2 with an empty contracts document', () => {
    const schema = chat();

    expect(withContracts(schema, docOf(schema, {}))).toBe(expected());
  });

  it('XC3.3 FR-89: records only for edges the schema does not have (orphans) are not exported', () => {
    const schema = chat();
    const orphan = docOf(schema, {
      gone: [{ id: 'c', form: 'http', method: 'GET', path: '/x', title: 'Сирота' }],
    });

    expect(withContracts(schema, orphan)).toBe(expected());
    // control: the same record on an edge of the schema does make a section
    const real = docOf(schema, {
      [schema.edges[1]!.id]: [
        { id: 'c', form: 'http', method: 'GET', path: '/x', title: 'Сирота' },
      ],
    });

    expect(withContracts(schema, real)).toContain('## Контракты');
  });

  it('XC3.4 a document without a renderer is a programmer error, never a silent 0.1.0 text', () => {
    const schema = chat();

    expect(() =>
      exportSchemaMarkdown(schema, labels, { doc: docOf(schema, {}) } as never),
    ).toThrow();
  });
});
