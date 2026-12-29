// @vitest-environment node
// SSD-473 (CT-T3): the section «Контракты» of the Markdown spec against reference texts written by hand from
// FR-102…FR-107, FR-110 and the S-15.4 / S-17.x scenarios (labels: the Russian sample RU_LABELS of CT-08).
// Layout details the requirements leave open (a caption is its own paragraph, the queue subsections after the
// edge subsections) follow the CT-08 report accepted by the lead and are marked "layout" below.
// S-17.2: without contracts the text is byte-equal to the 0.1.0 export (tests/fixtures/export, unchanged since
// the tag v0.1.0).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { MarkdownLabels } from '../../../src/common/types/export/export-markdown';
import type { ContractsFile } from '../../../src/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '../../../src/common/types/model/schema/schema';
import { blankSchema } from '../../../src/model/fixtures';
import { exportSchemaMarkdown } from '../../../src/export/markdown';
import { createContractsMarkdown } from '../../../src/export/contracts';
import { RU_LABELS } from '../../../src/export/contracts/labels.fixture';
import { mustParseSchema } from '../../format/support';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) =>
  readFileSync(path.resolve(here, '../../fixtures/export', name), 'utf8');

const labels: MarkdownLabels = {
  nodes: 'Узлы',
  edges: 'Связи',
  notes: 'Заметки',
  schemas: 'Схемы',
  fields: { tech: 'Технология' },
};
const renderer = createContractsMarkdown(RU_LABELS);
const withC = (s: SchemaFile, d: ContractsFile, r = renderer) =>
  exportSchemaMarkdown(s, labels, { doc: d, renderer: r });
const docOf = (s: SchemaFile, edges: Record<string, unknown[]>) =>
  ({ formatVersion: 1, schemaId: s.id, edges }) as unknown as ContractsFile;

/** The text without contracts with `section` put right before «## Заметки» (FR-102: after «Связи», before «Заметки»). */
function spliced(base: string, section: string): string {
  const at = base.indexOf('## Заметки');

  expect(at, 'control: the schema has notes').toBeGreaterThan(0);

  return `${base.slice(0, at)}${section}\n\n${base.slice(at)}`;
}

const node = (id: string, name: string, type = 'service') => ({ id, type, name });
const edge = (id: string, type: string, from: string, to: string, name?: string) => ({
  id,
  type,
  from: { node: from },
  to: { node: to },
  ...(name === undefined ? {} : { name }),
});
const at = (ids: string[]) => Object.fromEntries(ids.map((id, i) => [id, { x: i * 100, y: 0 }]));

// ---- reference 1: S-17.1, S-17.3, S-17.4, S-17.9, FR-104, FR-105

function loginSchema(): SchemaFile {
  return blankSchema({
    name: 'Вход',
    nodes: [
      node('web', 'Web App'),
      node('auth', 'Auth Service'),
      { id: 'n1', type: 'note', name: 'Вопрос' },
    ],
    edges: [edge('e1', 'http', 'web', 'auth', 'Вход')],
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
    const s = loginSchema();
    const base = exportSchemaMarkdown(s, labels);

    expect(withC(s, docOf(s, { e1: [tokenContract] }))).toBe(spliced(base, LOGIN_SECTION));
  });

  it('XC1.2 S-17.9: the field row has as many columns as the header', () => {
    const s = loginSchema();
    const md = withC(s, docOf(s, { e1: [tokenContract] }));
    const cols = (line: string) => line.replace(/\\\|/g, '').split('|').length;
    const header = md.split('\n').find((l) => l.startsWith('| Поле'))!;
    const row = md.split('\n').find((l) => l.startsWith('| login'))!;

    expect(cols(row)).toBe(cols(header));
  });

  it('XC1.3 S-17.7: the labels are the ones passed in; method, path and status codes are never translated', () => {
    const s = loginSchema();
    const en = createContractsMarkdown({
      ...RU_LABELS,
      section: 'Contracts',
      response: 'Response',
      signature: 'Signature',
    });
    const md = withC(s, docOf(s, { e1: [tokenContract] }), en);

    expect(md).toContain('\n## Contracts\n');
    expect(md).not.toContain('Контракты');
    expect(md).toContain('**Signature:** `POST /oauth/token`');
    expect(md).toContain('**Response 401**');
  });

  it('XC1.4 FR-110: the same model gives the same bytes, also with the edges of C in another key order', () => {
    const s = loginSchema();

    s.edges.push(edge('e2', 'http', 'auth', 'web'));
    const other = { id: 'c2', form: 'http', method: 'GET', path: '/back', title: 'Назад' };
    const a = withC(s, docOf(s, { e1: [tokenContract], e2: [other] }));
    const b = withC(s, docOf(s, { e2: [other], e1: [tokenContract] }));

    expect(b).toBe(a);
    // FR-103: the subsections follow the order of the edges of the schema
    expect(a.indexOf('### Web App → Auth Service')).toBeLessThan(
      a.indexOf('### Auth Service → Web App'),
    );
  });
});

// ---- reference 2: S-17.5 / FR-106 (a queue message described once), S-15.4 / S-17.8 (marks)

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
      edge('p1', 'async', 'ord', 'q'),
      edge('p2', 'async', 'inv', 'q'),
      edge('r1', 'async', 'q', 'bill'),
      edge('r2', 'async', 'q', 'an'),
      edge('g1', 'grpc', 'bill', 'an', 'Проверка'),
    ],
    layout: { nodes: at(['ord', 'inv', 'q', 'bill', 'an', 'n1']), edges: {} },
  });
}

const message = (id: string) => ({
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
});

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
  const contracts = (s: SchemaFile) =>
    docOf(s, {
      p1: [message('m1')],
      p2: [message('m2')],
      r1: [message('m3')],
      r2: [message('m4')],
      g1: [{ id: 'h1', form: 'http', title: 'Старый вход', method: 'POST', path: '/login' }],
    });

  it('XC2.1 the edge subsections up to the queue subsection equal the hand-written reference', () => {
    const s = queueSchema();
    const md = withC(s, contracts(s));
    const start = md.indexOf('## Контракты');
    const end = md.indexOf('### Очередь');

    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    expect(md.slice(start, end)).toBe(`${QUEUE_SECTION}\n\n`);
  });

  it('XC2.2 S-17.5: «Очередь Orders Queue» describes the message once, with all publishers and readers, the anchor the edges link to', () => {
    const s = queueSchema();
    const md = withC(s, contracts(s));
    const queue = md.slice(md.indexOf('### Очередь Orders Queue'), md.indexOf('## Заметки'));

    expect(queue.match(/^#### /gm)).toHaveLength(1);
    expect(queue).toContain('#### <a id="msg-q-m1"></a>OrderCreated @ orders\n');
    expect(queue).toContain('**Публикуют:** Order Service, Inventory\n');
    expect(queue).toContain('**Читают:** Billing, Analytics\n');
    // the content once: the payload table appears in the whole text exactly once
    expect(md.match(/\| orderId \| string \| да \|/g)).toHaveLength(1);
  });

  it('XC2.3 S-17.8: a gRPC contract with an empty method is «(не заполнен)»; the marks are not warnings (FR-107)', () => {
    const s = queueSchema();
    const d = contracts(s);

    (d.edges as Record<string, unknown[]>).g1!.push({
      id: 'g',
      form: 'grpc',
      title: 'Пинг',
      service: 'Health',
      method: '',
      call: 'unary',
    });
    const md = withC(s, d);

    expect(md).toContain('\n#### Пинг (не заполнен)\n');
    expect(md).toContain('\n#### Старый вход (форма HTTP)\n');
    expect(md).not.toMatch(/#### Пинг \(форма/);
  });
});

// ---- SSD-533 / SSD-541: the anchor of a queue message = msg-<queue id>-<contract id of the first copy of the group
// in the order of the edges of the schema>; stable, unique in the document, the link and the title agree

const anchorsOf = (md: string) => [...md.matchAll(/<a id="([^"]+)"><\/a>/g)].map((m) => m[1]!);
const linksOf = (md: string) => [...md.matchAll(/\]\(#([^)]+)\)/g)].map((m) => m[1]!);
const asyncMsg = (id: string, name: string, channel = 'orders') => ({
  id,
  form: 'async',
  name,
  channel,
  direction: 'forward',
  payload: [],
});
const qSchema = (edges: ReturnType<typeof edge>[], queues = ['q']) =>
  blankSchema({
    name: 'Q',
    nodes: [
      ...queues.map((q) => node(q, `Queue ${q}`, 'queue')),
      node('a', 'A'),
      node('b', 'B'),
      { id: 'n1', type: 'note', name: 'Вопрос' },
    ],
    edges,
    layout: { nodes: at([...queues, 'a', 'b', 'n1']), edges: {} },
  });
/** the line of the queue section under which the anchor of the group `name` stands */
const anchorOfGroup = (md: string, title: string): string | undefined =>
  new RegExp(`<a id="([^"]+)"></a>${title}\n`).exec(md)?.[1];

describe('XC4 SSD-533: stable and unique anchors of queue messages', () => {
  it('XC4.1 the anchor of a group does not move when OTHER groups of the queue merge, split or appear', () => {
    const base = [edge('p1', 'async', 'a', 'q'), edge('p2', 'async', 'b', 'q')];
    const run = (edges: ReturnType<typeof edge>[], recs: Record<string, unknown[]>) => {
      const s = qSchema(edges);

      return withC(s, docOf(s, recs));
    };

    const alone = run(base, { p1: [asyncMsg('mA', 'Alpha')], p2: [asyncMsg('mB', 'Beta')] });

    expect(anchorOfGroup(alone, 'Alpha @ orders')).toBe('msg-q-mA');
    expect(anchorOfGroup(alone, 'Beta @ orders')).toBe('msg-q-mB');
    // another group appears BEFORE Alpha in the order of the edges: Alpha keeps its anchor
    const added = run([edge('p0', 'async', 'b', 'q'), ...base], {
      p0: [asyncMsg('mNew', 'Gamma')],
      p1: [asyncMsg('mA', 'Alpha')],
      p2: [asyncMsg('mB', 'Beta')],
    });

    expect(anchorOfGroup(added, 'Alpha @ orders')).toBe('msg-q-mA');
    expect(anchorOfGroup(added, 'Gamma @ orders')).toBe('msg-q-mNew');
    // Beta merges into Gamma (the same name and channel): Alpha is untouched, the merged group keeps the first copy
    const merged = run([edge('p0', 'async', 'b', 'q'), ...base], {
      p0: [asyncMsg('mNew', 'Gamma')],
      p1: [asyncMsg('mA', 'Alpha')],
      p2: [asyncMsg('mB', 'Gamma')],
    });

    expect(anchorOfGroup(merged, 'Alpha @ orders')).toBe('msg-q-mA');
    expect(anchorsOf(merged).sort()).toEqual(['msg-q-mA', 'msg-q-mNew']);
    // the merged group splits again (control for the merge above: the anchors are back)
    expect(anchorOfGroup(added, 'Beta @ orders')).toBe('msg-q-mB');
  });

  it('XC4.2 the anchor is the contract id of the FIRST copy in the order of the edges of the schema, not of the records', () => {
    const edges = [edge('p1', 'async', 'a', 'q'), edge('p2', 'async', 'b', 'q')];
    const s = qSchema(edges);
    // the same name on both edges; the records of C are written p2-first, the schema order wins
    const md = withC(
      s,
      docOf(s, { p2: [asyncMsg('second', 'Same')], p1: [asyncMsg('first', 'Same')] }),
    );

    expect(anchorsOf(md)).toEqual(['msg-q-first']);
  });

  it('XC4.3 a clash is resolved in the order of the document: the first anchor is plain, the next -2, -3; every link leads to its own group', () => {
    // queue «a» + contract «b-c» and queue «a-b» + contract «c» both join to msg-a-b-c; and a duplicate contract id in one queue
    const s = blankSchema({
      name: 'Q',
      nodes: [
        node('a', 'Queue a', 'queue'),
        node('a-b', 'Queue ab', 'queue'),
        node('s', 'S'),
        { id: 'n1', type: 'note', name: 'Вопрос' },
      ],
      edges: [
        edge('e1', 'async', 's', 'a'),
        edge('e2', 'async', 's', 'a'),
        edge('e3', 'async', 's', 'a-b'),
        edge('e4', 'async', 's', 'a-b'),
        edge('e5', 'async', 's', 'a-b'),
      ],
      layout: { nodes: at(['a', 'a-b', 's', 'n1']), edges: {} },
    });
    const md = withC(
      s,
      docOf(s, {
        e1: [asyncMsg('b-c', 'One')],
        e2: [asyncMsg('dup', 'Two')],
        e3: [asyncMsg('c', 'Three')],
        e4: [asyncMsg('dup', 'Four')],
        e5: [asyncMsg('dup', 'Five')],
      }),
    );

    expect(anchorOfGroup(md, 'One @ orders')).toBe('msg-a-b-c');
    expect(anchorOfGroup(md, 'Three @ orders')).toBe('msg-a-b-c-2');
    expect(anchorOfGroup(md, 'Two @ orders')).toBe('msg-a-dup');
    // the queue «a-b»: «dup» clashes with nothing of the queue «a» (another prefix); Four and Five clash with each
    // other: the group that stands FIRST in the document has the plain anchor, the next one -2
    const four = anchorOfGroup(md, 'Four @ orders')!;
    const five = anchorOfGroup(md, 'Five @ orders')!;
    const [first, next] =
      md.indexOf(`id="${four}"`) < md.indexOf(`id="${five}"`) ? [four, five] : [five, four];

    expect(first).toBe('msg-a-b-dup');
    expect(next).toBe('msg-a-b-dup-2');
    const ids = anchorsOf(md);

    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(5);
    // each link points at an anchor of the document and the five links are the five different anchors
    expect(new Set(linksOf(md))).toEqual(new Set(ids));
    // the link of an edge leads to the group of ITS record
    const sect = (edgeTitle: string) =>
      md.slice(
        md.indexOf(`### ${edgeTitle}`),
        md.indexOf('### ', md.indexOf(`### ${edgeTitle}`) + 4),
      );

    expect(sect('S → Queue ab, Async.')).toContain('(#msg-a-b-c-2)');
  });

  it('XC4.4 an unnamed message: the title is «Сообщение без имени» + the mark, the link on the edge says the same; the channel is a signature line', () => {
    for (const name of ['', '   ']) {
      const s = qSchema([edge('p1', 'async', 'a', 'q'), edge('r1', 'async', 'q', 'b')]);
      const md = withC(
        s,
        docOf(s, { p1: [asyncMsg('m1', name, 'orders')], r1: [asyncMsg('m2', name, 'orders')] }),
      );
      const titles = [...md.matchAll(/#### <a id="([^"]+)"><\/a>(.*)\n/g)];

      expect(titles.length, `control: groups exist (name ${JSON.stringify(name)})`).toBeGreaterThan(
        0,
      );
      const links = [...md.matchAll(/\[([^\]]*)\]\(#([^)]+)\)/g)];

      expect(links.length).toBe(2);

      for (const t of titles) {
        // the title = the label + the mark (S-17.8: an empty name is «не заполнен»)
        expect(t[2]).toBe('Сообщение без имени (не заполнен)');
      }

      for (const l of links) {
        expect(l[1]).toBe('Сообщение без имени');
        expect(titles.some((t) => t[1] === l[2] && t[2]!.startsWith(l[1]!))).toBe(true);
      }

      expect(md).toContain('**Подпись:** `@ orders`');
    }
  });
});

// ---- S-17.2 / FR-102 / FR-89: without contracts the 0.1.0 bytes

describe('XC3 S-17.2: no contracts -> the 0.1.0 text byte for byte', () => {
  const chat = () => mustParseSchema(fixture('chat.schema.json'));
  const expected = () => fixture('chat.expected.md.txt');

  it('XC3.1 without the contracts argument', () => {
    expect(exportSchemaMarkdown(chat(), labels)).toBe(expected());
  });

  it('XC3.2 with an empty contracts document', () => {
    const s = chat();

    expect(withC(s, docOf(s, {}))).toBe(expected());
  });

  it('XC3.3 FR-89: records only for edges the schema does not have (orphans) are not exported', () => {
    const s = chat();
    const orphan = docOf(s, {
      gone: [{ id: 'c', form: 'http', method: 'GET', path: '/x', title: 'Сирота' }],
    });

    expect(withC(s, orphan)).toBe(expected());
    // control: the same record on an edge of the schema does make a section
    const real = docOf(s, {
      [s.edges[1]!.id]: [{ id: 'c', form: 'http', method: 'GET', path: '/x', title: 'Сирота' }],
    });

    expect(withC(s, real)).toContain('## Контракты');
  });

  it('XC3.4 a document without a renderer is a programmer error, never a silent 0.1.0 text', () => {
    const s = chat();

    expect(() => exportSchemaMarkdown(s, labels, { doc: docOf(s, {}) } as never)).toThrow();
  });
});
