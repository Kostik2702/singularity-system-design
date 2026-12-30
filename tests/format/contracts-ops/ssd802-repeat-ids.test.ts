// SSD-802 (тестер, T-full): операции модели при повторе id частей и контрактов. Сценарии S-1…S-3, S-7, S-9, S-12…S-17.
// Ожидания посчитаны руками по правилам FR-1…FR-10: часть узнают по незнакомому ключу `mark`, запись - по месту на связи.
import { applyPatches, enablePatches, produceWithPatches } from 'immer';
import { describe, expect, it } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import {
  addContractPart,
  emptyContractsFile,
  joinQueueMessage,
  moveContractPart,
  partAddresses,
  partStep,
  removeContractPart,
  setContractValue,
  usageCount,
} from '@/model/contracts';
import { CONTRACT_FORMS, readContract } from '@/model/contracts/forms';
import { queueGroupOf } from '@/model/contracts/queue';
import { serializeContracts } from '@/storage/serialization';

enablePatches();

type Raw = Record<string, unknown>;

function node(id: string, type: string) {
  return { id, type, name: id };
}

function link(id: string, from: string, to: string, type = 'async') {
  return {
    id,
    type,
    from: { node: from },
    to: { node: to },
  };
}

const graph = {
  nodes: [node('s1', 'service'), node('q', 'queue'), node('s2', 'service'), node('s3', 'service')],
  edges: [
    link('e1', 's1', 'q'),
    link('e2', 'q', 's2'),
    link('e3', 'q', 's3'),
    link('web', 's1', 's2', 'http'),
  ],
} as unknown as SchemaGraph;

function docOf(edges: Record<string, unknown[]>): ContractsFile {
  return { ...emptyContractsFile('sch_1'), edges } as ContractsFile;
}

/** Операция с проверкой отмены и повтора: содержимое и текст файла возвращаются точно. */
function run(doc: ContractsFile, op: (draft: ContractsFile) => void): ContractsFile {
  const [next, patches, inverse] = produceWithPatches(doc, (draft) => {
    op(draft as ContractsFile);
  });
  const undone = applyPatches(next, inverse);

  expect(undone).toEqual(doc);
  expect(serializeContracts(undone)).toBe(serializeContracts(doc));
  expect(applyPatches(undone, patches)).toEqual(next);

  return next;
}

/** `p:A` - часть с id `p` и содержимым A; в `mark` - буква. */
function parts(spec: string, extra: (mark: string) => Raw = () => ({})): Raw[] {
  return spec
    .split(' ')
    .filter((text) => text !== '')
    .map((text) => {
      const [id, mark] = text.split(':') as [string, string];

      return { id, name: `n${mark}`, type: 'string', mark, ...extra(mark) };
    });
}

function show(list: unknown): string {
  return (list as Raw[]).map((part) => `${String(part['id'])}:${String(part['mark'])}`).join(' ');
}

/** Адрес части на месте `place`, каким его строит экран. */
function getAddress(list: unknown, place: number) {
  return partAddresses((list as Raw[]).map((part) => part['id'] as string))[place]!;
}

function http(extra: Raw): Raw {
  return { id: 'h', form: 'http', method: 'GET', path: '/x', ...extra };
}

const web = { edgeId: 'web', contractId: 'h' };

function at(doc: ContractsFile, edgeId: string, place = 0) {
  return (doc.edges[edgeId] as unknown as Raw[])[place]!;
}

describe('SSD-802 S-1: правка значения второй части с тем же id', () => {
  it.each<[string, Raw, string, string, unknown]>([
    ['ответ HTTP', http({}), 'responses', 'description', 'new'],
    ['ответ HTTP, код', http({}), 'responses', 'status', 503],
    ['ответ HTTP, пример', http({}), 'responses', 'example', '{}'],
    [
      'ответное сообщение',
      { id: 'h', form: 'websocket', message: { name: 'm', direction: 'forward' } },
      'replies',
      'direction',
      'backward',
    ],
    [
      'ошибка gRPC',
      { id: 'h', form: 'grpc', service: 's', method: 'm', call: 'unary' },
      'errors',
      'status',
      'ABORTED',
    ],
    [
      'ошибка Data',
      { id: 'h', form: 'data', operation: 'read', object: 'o' },
      'errors',
      'code',
      'E9',
    ],
    ['поле запроса, имя', http({}), 'query', 'name', 'x'],
    ['поле запроса, тип', http({}), 'query', 'type', 'number'],
    ['поле запроса, обязательность', http({}), 'query', 'required', true],
  ])('%s', (_name, contract, key, field, value) => {
    const list = parts('p:A p:B');
    const doc = docOf({ web: [{ ...contract, [key]: list }] });
    const next = run(doc, (draft) =>
      setContractValue(draft, graph, { ...web, path: [key, 1, field], value }),
    );

    expect(at(next, 'web')[key]).toEqual([list[0], { ...list[1], [field]: value }]);
  });
});

describe('SSD-802 S-2, S-3: удаление и порядок', () => {
  it.each([
    ['p:A p:B', 1, 'p:A'],
    ['p:A p:B', 0, 'p:B'],
    ['p:A p:B p:C', 1, 'p:A p:C'],
    ['p:A p:B p:C', 2, 'p:A p:B'],
    ['p:A q:C p:B', 2, 'p:A q:C'],
    ['q:C p:A p:B', 1, 'q:C p:B'],
  ])('S-2 [%s], «Удалить» на месте %i', (was, place, becomes) => {
    for (const key of ['responses', 'query']) {
      const list = parts(was);
      const next = run(docOf({ web: [http({ [key]: list })] }), (draft) =>
        removeContractPart(draft, graph, { ...web, path: [key], partId: getAddress(list, place) }),
      );

      expect(show(at(next, 'web')[key])).toBe(becomes);
    }
  });

  it.each([
    ['p:A p:B', 1, 0, 'p:B p:A'],
    ['p:A p:B', 0, 1, 'p:B p:A'],
    ['p:A q:C p:B', 2, 1, 'p:A p:B q:C'],
    ['p:A p:B p:C', 1, 2, 'p:A p:C p:B'],
    ['p:A p:B q:C', 2, 1, 'p:A q:C p:B'],
  ])('S-3 [%s], с места %i на %i', (was, from, to, becomes) => {
    const list = parts(was);
    const next = run(docOf({ web: [http({ responses: list })] }), (draft) =>
      moveContractPart(draft, graph, {
        ...web,
        path: ['responses'],
        partId: getAddress(list, from),
        to,
      }),
    );

    expect(show(at(next, 'web')['responses'])).toBe(becomes);
  });
});

describe('SSD-802 S-9: повтор внутри повтора', () => {
  const body = (card: string) => parts(`f:${card}X f:${card}Y`);
  const start = () =>
    docOf({
      web: [
        http({
          responses: [
            { id: 'p', mark: 'A', body: body('a') },
            { id: 'p', mark: 'B', body: body('b') },
          ],
        }),
      ],
    });
  const inBody: ContractPath = ['responses', 1, 'body'];

  it.each<[string, (draft: ContractsFile) => void, string, string]>([
    [
      'меняют имя',
      (draft) =>
        setContractValue(draft, graph, { ...web, path: [...inBody, 1, 'name'], value: 'new' }),
      'f:bX f:bY',
      'new',
    ],
    [
      'удаляют',
      (draft) => removeContractPart(draft, graph, { ...web, path: inBody, partId: 1 }),
      'f:bX',
      'nbX',
    ],
    [
      'двигают выше',
      (draft) => moveContractPart(draft, graph, { ...web, path: inBody, partId: 1, to: 0 }),
      'f:bY f:bX',
      'nbX',
    ],
  ])('%s', (_name, op, order, lastName) => {
    const cards = at(run(start(), op), 'web')['responses'] as Raw[];

    expect(cards[0]).toEqual({ id: 'p', mark: 'A', body: body('a') });
    const list = cards[1]!['body'] as Raw[];

    expect(show(list)).toBe(order);
    expect(list.at(-1)!['name']).toBe(lastName);
  });
});

describe('SSD-802 S-7: длинная работа совпадает с эталоном', () => {
  /** mulberry32: одинаковая последовательность при одном начальном числе. */
  const random = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);

    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };

  function play(seed: number) {
    const nextRandom = random(seed);
    const nextInteger = (count: number) => Math.floor(nextRandom() * count);
    const made = (i: number): Raw => ({
      id: 'pqr'[nextInteger(3)]!,
      name: `n${i}`,
      type: 'string',
      mark: i,
    });
    let model = Array.from({ length: 2 + nextInteger(7) }, (_, i) => made(i)); // эталон: простой массив
    const first = structuredClone(model);
    let doc = docOf({ web: [http({ query: structuredClone(model) })] });
    const start = doc;

    type Step = {
      undo: Parameters<typeof applyPatches>[1];
      redo: Parameters<typeof applyPatches>[1];
    };
    const undo: (Step & { before: Raw[]; after: Raw[] })[] = [];
    const redo: typeof undo = [];
    const seen = { set: 0, remove: 0, move: 0, add: 0, undo: 0, redo: 0, repeats: 0 };
    let made2 = 100;
    const act = (op: (draft: ContractsFile) => void, after: Raw[]) => {
      const [next, patches, inverse] = produceWithPatches(doc, (draft) =>
        op(draft as ContractsFile),
      );

      doc = next;
      undo.push({ undo: inverse, redo: patches, before: model, after });
      redo.length = 0;
      model = after;
    };

    for (let i = 0; i < 200; i++) {
      const place = nextInteger(model.length);
      const partId = model.length > 0 ? getAddress(model, place) : '';

      if (typeof partId === 'number') {
        seen.repeats += 1;
      }

      const kind = nextInteger(12);

      if (kind < 4 && model.length > 0) {
        seen.set += 1;
        const after = model.map((part, index) =>
          index === place ? { ...part, name: `s${i}` } : part,
        );
        const path = ['query', partStep(partId), 'name'];

        act((draft) => setContractValue(draft, graph, { ...web, path, value: `s${i}` }), after);
      } else if (kind < 6 && model.length > 0) {
        seen.remove += 1;
        const after = model.filter((_, index) => index !== place);

        act(
          (draft) => removeContractPart(draft, graph, { ...web, path: ['query'], partId }),
          after,
        );
      } else if (kind < 8 && model.length > 1) {
        seen.move += 1;
        const to = nextInteger(model.length);
        const after = model.filter((_, index) => index !== place);

        after.splice(to, 0, model[place]!);
        act(
          (draft) => moveContractPart(draft, graph, { ...web, path: ['query'], partId, to }),
          after,
        );
      } else if (kind < 9) {
        // приложение добавляет только новый id; повтор получают из начального списка
        seen.add += 1;
        const part = { ...made(made2++), id: `new${i}` };

        act(
          (draft) => addContractPart(draft, graph, { ...web, path: ['query'], part }),
          [...model, part],
        );
      } else if (kind < 11 && undo.length > 0) {
        seen.undo += 1;
        const step = undo.pop()!;

        doc = applyPatches(doc, step.undo);
        redo.push(step);
        model = step.before;
      } else if (redo.length > 0) {
        seen.redo += 1;
        const step = redo.pop()!;

        doc = applyPatches(doc, step.redo);
        undo.push(step);
        model = step.after;
      }

      expect(at(doc, 'web')['query'] ?? []).toEqual(model);
    }

    const end = JSON.stringify(doc);

    while (undo.length > 0) {
      doc = applyPatches(doc, undo.pop()!.undo);
    }

    expect(doc).toEqual(start);
    expect(at(doc, 'web')['query']).toEqual(first);

    return { end, seen };
  }

  it('100 начальных чисел по 200 действий; повторный запуск даёт то же', () => {
    const total = { set: 0, remove: 0, move: 0, add: 0, undo: 0, redo: 0, repeats: 0 };

    for (let seed = 1; seed <= 100; seed++) {
      const { end, seen } = play(seed);

      if (seed <= 10) {
        expect(play(seed).end).toBe(end);
      }

      for (const key of Object.keys(total) as (keyof typeof total)[]) {
        total[key] += seen[key];
      }
    }

    // контроль: каждый вид действия был, и повторы среди адресов встречались
    for (const count of Object.values(total)) {
      expect(count).toBeGreaterThan(300);
    }
  });
});

describe('SSD-802 S-12: пути предупреждений', () => {
  const warnings = (contract: Raw) =>
    CONTRACT_FORMS[(contract as { form: 'http' }).form]
      .warnings(contract as never)
      .map((warning) => `${warning.code} ${JSON.stringify(warning.path)}`);
  const named = (...names: string[]) => names.map((name) => ({ id: 'p', name, type: 'string' }));
  const first = '{"id":"p"}';

  it('поле без имени и повтор имени', () => {
    expect(warnings(http({ query: named('id', '') }))).toEqual([
      'field_no_name ["query",1,"name"]',
    ]);
    expect(warnings(http({ query: named('', 'id') }))).toEqual([
      `field_no_name ["query",${first},"name"]`,
    ]);
    expect(warnings(http({ query: named('id', 'id', 'at') }))).toEqual([
      `duplicate_field ["query",${first},"name"]`,
      'duplicate_field ["query",1,"name"]',
    ]);
  });
  it.each<[string, (fields: Raw[]) => Raw, string]>([
    [
      'заголовки ответа',
      (headers) =>
        http({
          responses: [
            { id: 'p', headers: named('a') },
            { id: 'p', headers },
          ],
        }),
      '["responses",1,"headers",{"id":"p"},"name"]',
    ],
    [
      'тело ответа',
      (body) =>
        http({
          responses: [
            { id: 'p', body: named('a') },
            { id: 'p', body },
          ],
        }),
      '["responses",1,"body",{"id":"p"},"name"]',
    ],
    [
      'поля ответного сообщения',
      (fields) => ({
        id: 'w',
        form: 'websocket',
        message: { name: 'm', direction: 'forward' },
        replies: [
          { id: 'p', name: 'r', direction: 'forward', fields: named('a') },
          { id: 'p', name: 's', direction: 'forward', fields },
        ],
      }),
      '["replies",1,"fields",{"id":"p"},"name"]',
    ],
  ])('вложенный блок второй карточки: %s', (_name, make, path) => {
    expect(warnings(make(named('')))).toEqual([`field_no_name ${path}`]);
  });
  it('статусы gRPC: предупреждение у второй и третьей', () => {
    const errors = [
      { id: 'p', status: 'NOT_FOUND' },
      { id: 'p', status: 'INTERNAL' },
      { id: 'q', status: 'INTERNAL' },
    ];

    expect(
      warnings({ id: 'g', form: 'grpc', service: 's', method: 'm', call: 'unary', errors }),
    ).toEqual([
      'duplicate_status ["errors",1,"status"]',
      'duplicate_status ["errors",{"id":"q"},"status"]',
    ]);
  });
});

function message(id: string, name: string, content: string, extra: Raw = {}): Raw {
  return {
    id,
    form: 'async',
    name,
    channel: 'orders',
    direction: 'forward',
    description: content,
    ...extra,
  };
}

describe('SSD-802 S-13: копии меняются на том же месте', () => {
  const ids = { e1: ['x', 'y', 'z'], e2: ['p', 'p', 'q'], e3: ['z', 'q', 'q'] } as const;

  type Edge = keyof typeof ids;
  const letters = ['A', 'B', 'C'];
  const payload = (edge: Edge) => parts(ids[edge].map((id, i) => `${id}:${letters[i]}`).join(' '));
  const start = () =>
    docOf(
      Object.fromEntries(
        (Object.keys(ids) as Edge[]).map((edgeId) => [
          edgeId,
          [message(`m_${edgeId}`, 'Order', 'same', { payload: payload(edgeId) })],
        ]),
      ),
    );
  const describeAt = (place: number) => (list: Raw[]) =>
    list.map((part, i) => (i === place ? { ...part, description: 'new' } : part));

  it.each<[Edge, string, number, (list: Raw[]) => Raw[]]>([
    ['e2', 'описание', 1, describeAt(1)],
    ['e2', 'удалить', 1, ([first, , contract]) => [first!, contract!]],
    ['e2', 'выше', 1, ([first, second, contract]) => [second!, first!, contract!]],
    ['e2', 'описание', 2, describeAt(2)],
    ['e3', 'ниже', 1, ([first, second, contract]) => [first!, contract!, second!]],
    ['e1', 'удалить', 1, ([first, , contract]) => [first!, contract!]],
    ['e2', 'добавить', 0, (list) => [...list, { id: 'new', name: '', type: 'string' }]],
  ])('%s: %s, место %i', (edge, action, place, expected) => {
    const address = { edgeId: edge, contractId: `m_${edge}` };
    const path = ['payload'];
    const partId = getAddress(payload(edge), place);
    const next = run(start(), (draft) => {
      if (action === 'описание') {
        const step = partStep(partId);

        setContractValue(draft, graph, {
          ...address,
          path: [...path, step, 'description'],
          value: 'new',
        });
      } else if (action === 'удалить') {
        removeContractPart(draft, graph, { ...address, path, partId });
      } else if (action === 'добавить') {
        const part = { id: 'new', name: '', type: 'string' };

        addContractPart(draft, graph, { ...address, path, part });
      } else {
        moveContractPart(draft, graph, { ...address, path, partId, to: action === 'выше' ? 0 : 2 });
      }
    });

    for (const edgeId of Object.keys(ids) as Edge[]) {
      expect(at(next, edgeId)['payload'], edgeId).toEqual(expected(payload(edgeId)));
      expect(usageCount(graph, next, { edgeId, contractId: `m_${edgeId}` }), edgeId).toBe(3);
    }
  });
});

describe('SSD-802 S-14: запись с другим составом - другое сообщение', () => {
  it.each<[string, Raw[]]>([
    ['обратный порядок', parts('p:B p:A')],
    ['короче', parts('p:A')],
    ['длиннее', parts('p:A p:B p:C')],
    ['required: false', parts('p:A p:B', (mark) => (mark === 'B' ? { required: false } : {}))],
  ])('%s', (_name, other) => {
    const same = () => parts('p:A p:B');
    const doc = docOf({
      e1: [message('m1', 'Order', 'd', { payload: same() })],
      e2: [message('m2', 'Order', 'd', { payload: same() })],
      e3: [message('m3', 'Order', 'd', { payload: other })],
    });

    expect(queueGroupOf(graph, doc, { edgeId: 'e2', contractId: 'm2' })).toMatchObject({
      hasConflict: true,
      copies: [{ edgeId: 'e1' }, { edgeId: 'e2' }],
    });
    const next = run(doc, (draft) =>
      setContractValue(draft, graph, {
        edgeId: 'e2',
        contractId: 'm2',
        path: ['payload', 1, 'description'],
        value: 'new',
      }),
    );
    const [first, second] = same();

    for (const edgeId of ['e1', 'e2']) {
      expect(at(next, edgeId)['payload']).toEqual([first, { ...second, description: 'new' }]);
    }

    expect(next.edges['e3']).toBe(doc.edges['e3']);
  });
});

/** Места записей, которые отличаются от исходных: `e1[1]`. */
function changed(before: ContractsFile, after: ContractsFile): string[] {
  return Object.keys(before.edges).flatMap((edgeId) =>
    before.edges[edgeId]!.flatMap((contract, i) => {
      const same = JSON.stringify(contract) === JSON.stringify(after.edges[edgeId]![i]);

      return same ? [] : [`${edgeId}[${i}]`];
    }),
  );
}

describe('SSD-802 S-15: повтор id контракта не уводит правку в чужое сообщение', () => {
  const other = (id: string, form: string): Raw => ({ id, form, description: 'B' });

  it.each<[string, Record<string, unknown[]>, string, string, string[]]>([
    [
      '1',
      {
        e1: [message('m2', 'Order', 'B')],
        e2: [message('m1', 'Order', 'A'), message('m1', 'Order', 'B')],
      },
      'e2',
      'm1',
      ['e2[0]'],
    ],
    [
      '2',
      {
        e1: [message('m1', 'Paid', 'A'), message('m1', 'Order', 'B')],
        e2: [message('m2', 'Order', 'B')],
      },
      'e2',
      'm2',
      ['e1[1]', 'e2[0]'],
    ],
    [
      '3',
      {
        e1: [{ ...http({}), id: 'm1', description: 'B' }, message('m1', 'Order', 'B')],
        e2: [message('m2', 'Order', 'B')],
      },
      'e1',
      'm1',
      ['e1[0]'],
    ],
    [
      '4',
      {
        e1: [other('m1', 'future'), message('m1', 'Order', 'B')],
        e2: [message('m2', 'Order', 'B')],
      },
      'e2',
      'm2',
      ['e1[1]', 'e2[0]'],
    ],
    [
      '5',
      {
        e1: [message('m1', 'Paid', 'A'), message('m1', 'Sent', 'C'), message('m1', 'Order', 'B')],
        e2: [message('m2', 'Order', 'B')],
      },
      'e2',
      'm2',
      ['e1[2]', 'e2[0]'],
    ],
    [
      '6',
      {
        e1: [
          null,
          message('m1', 'Paid', 'A'),
          { form: 'async', name: 'x' },
          message('m1', 'Order', 'B'),
        ],
        e2: [message('m2', 'Order', 'B')],
      },
      'e2',
      'm2',
      ['e1[3]', 'e2[0]'],
    ],
    [
      '7',
      {
        e1: [message('m2', 'Paid', 'A'), message('m2', 'Order', 'B')],
        e2: [message('m1', 'Paid', 'D'), message('m1', 'Order', 'B'), message('m3', 'Order', 'B')],
      },
      'e2',
      'm3',
      ['e1[1]', 'e2[1]', 'e2[2]'],
    ],
  ])('строка %s', (_, edges, edgeId, contractId, expected) => {
    const doc = docOf(edges);
    const next = run(doc, (draft) =>
      setContractValue(draft, graph, { edgeId, contractId, path: ['description'], value: 'new' }),
    );

    expect(changed(doc, next)).toEqual(expected);
  });
});

describe('SSD-802, возврат лида: очистка общего поля, когда копия - повтор id', () => {
  // Очищенный ключ удаляют заменой записи целиком: замена должна встать на место копии, а не первой записи связи.
  const full = (id: string, name: string, mark: string): Raw =>
    message(id, name, `d${mark}`, {
      title: `t${mark}`,
      example: `x${mark}`,
      payload: parts('p:A p:B', () => ({ description: `f${mark}` })),
    });
  const start = () =>
    docOf({
      e1: [full('m1', 'Paid', 'A'), full('m3', 'Sent', 'C'), full('m1', 'Order', 'B')],
      e2: [full('m2', 'Order', 'B')],
    });
  const without = (raw: Raw, key: string): Raw =>
    Object.fromEntries(Object.entries(raw).filter(([keyName]) => keyName !== key));

  it.each(['description', 'example', 'title', 'channel', 'payload'])('ключ %s', (key) => {
    const doc = start();
    const next = run(doc, (draft) =>
      setContractValue(draft, graph, {
        edgeId: 'e2',
        contractId: 'm2',
        path: [key],
        value: key === 'payload' ? undefined : '',
      }),
    );
    const expected = docOf({
      e1: [at(doc, 'e1', 0), at(doc, 'e1', 1), without(at(doc, 'e1', 2), key)],
      e2: [without(at(doc, 'e2'), key)],
    });

    expect(serializeContracts(next)).toBe(serializeContracts(expected));
    expect(next.edges['e1']![0]).toBe(doc.edges['e1']![0]);
    expect(usageCount(graph, next, { edgeId: 'e2', contractId: 'm2' })).toBe(2);
  });

  it('описание второй части payload: очищено у обеих копий, первая запись и первые части прежние', () => {
    const doc = start();
    const path = ['payload', 1, 'description'];
    const next = run(doc, (draft) =>
      setContractValue(draft, graph, { edgeId: 'e2', contractId: 'm2', path, value: '' }),
    );

    expect(changed(doc, next)).toEqual(['e1[2]', 'e2[0]']);

    for (const raw of [at(next, 'e1', 2), at(next, 'e2')]) {
      const [first, second] = full('x', 'Order', 'B')['payload'] as Raw[];

      expect(raw['payload']).toEqual([first, without(second!, 'description')]);
    }
  });
});

describe('SSD-802, возврат лида: присоединение к сообщению рядом с повтором id', () => {
  // `joinQueueMessage` тоже заменяет запись целиком.
  const empty = (id: string, name: string): Raw => {
    const raw = message(id, name, '');

    delete raw['description'];

    return raw;
  };

  it('содержимое получает первая запись с этим id на своём месте, соседи и повтор прежние', () => {
    const doc = docOf({
      e1: [message('m9', 'Paid', 'A'), empty('m1', 'Order'), message('m1', 'Sent', 'C')],
      e2: [message('m2', 'Order', 'B')],
    });
    const next = run(doc, (draft) =>
      joinQueueMessage(draft, graph, { edgeId: 'e1', contractId: 'm1' }),
    );

    expect(next.edges['e1']).toEqual([
      message('m9', 'Paid', 'A'),
      message('m1', 'Order', 'B'),
      message('m1', 'Sent', 'C'),
    ]);
    expect(next.edges['e2']).toBe(doc.edges['e2']);
  });
  it('источник - запись-повтор другой связи: берётся её содержимое, а не первой с этим id', () => {
    const doc = docOf({
      e1: [message('m1', 'Paid', 'A'), message('m1', 'Order', 'B')],
      e2: [message('m9', 'Sent', 'C'), empty('m2', 'Order')],
    });
    const next = run(doc, (draft) =>
      joinQueueMessage(draft, graph, { edgeId: 'e2', contractId: 'm2' }),
    );

    expect(next.edges['e2']).toEqual([message('m9', 'Sent', 'C'), message('m2', 'Order', 'B')]);
    expect(next.edges['e1']).toBe(doc.edges['e1']);
  });
});

describe('SSD-802 S-17: запись и её повтор - копии одного сообщения', () => {
  it.each<[string, string, string, string]>([
    ['e2, описание', 'e2', 'm2', 'description'],
    ['первая e1, описание', 'e1', 'm1', 'description'],
    ['e2, имя', 'e2', 'm2', 'name'],
    ['первая e1, канал', 'e1', 'm1', 'channel'],
  ])('%s', (_name, edgeId, contractId, key) => {
    const doc = docOf({
      e1: [message('m1', 'Order', 'A'), message('m1', 'Order', 'A')],
      e2: [message('m2', 'Order', 'A')],
    });
    const next = run(doc, (draft) =>
      setContractValue(draft, graph, { edgeId, contractId, path: [key], value: 'new' }),
    );

    expect(changed(doc, next)).toEqual(['e1[0]', 'e1[1]', 'e2[0]']);
    expect(
      Object.values(next.edges).map((list) => (list as Contract[]).map((contract) => contract.id)),
    ).toEqual([['m1', 'm1'], ['m2']]);
    expect(queueGroupOf(graph, next, { edgeId, contractId })).toMatchObject({ hasConflict: false });
    // было 3 (записи), стало 2 (связи e1 и e2): SSD-815, FR-5 - повтор id лежит на той же связи
    expect(usageCount(graph, next, { edgeId, contractId })).toBe(2);
  });
});

describe('SSD-802: место на экране равно месту в файле', () => {
  // Экран берёт место из прочитанного контракта. Часть, которую чтение могло бы пропустить (не запись, без id, id не
  // строка), делает нечитаемым весь контракт: правка закрыта, и место не съезжает.
  const LISTS: Record<string, [Raw, string[]]> = {
    http: [{ method: 'GET', path: '/x' }, ['pathParams', 'query', 'headers', 'body', 'responses']],
    grpc: [
      { service: 's', method: 'm', call: 'unary' },
      ['metadata', 'request.fields', 'response.fields', 'errors'],
    ],
    websocket: [
      { message: { name: 'm', direction: 'forward' } },
      ['message.fields', 'replies', 'errors'],
    ],
    async: [{ name: 'n', direction: 'forward' }, ['headers', 'payload', 'errors']],
    data: [{ operation: 'read', object: 'o' }, ['condition', 'data', 'result', 'errors']],
    generic: [{ operation: 'o' }, ['input', 'output', 'errors']],
  };
  const good = (id: unknown, mark: string): Raw => ({
    id,
    name: mark,
    type: 'string',
    status: undefined,
    direction: 'forward',
    mark,
  });
  const cases = Object.entries(LISTS).flatMap(([form, [base, lists]]) =>
    lists.map((path): [string, string, Raw] => [form, path, base]),
  );
  const contractWith = (form: string, base: Raw, path: string, list: unknown[]): Raw => {
    const contract = structuredClone({ id: 'c', form, ...base }) as Raw;
    const keys = path.split('.');
    let holder = contract;

    for (const keyName of keys.slice(0, -1)) {
      holder = (holder[keyName] ??= {}) as Raw;
    }

    const status = form === 'grpc' && path === 'errors' ? 'INTERNAL' : undefined;

    holder[keys.at(-1)!] = list.map((part) => {
      if (part === null || typeof part !== 'object' || Array.isArray(part)) {
        return part;
      }

      return JSON.parse(JSON.stringify({ ...part, status })) as Raw;
    });

    return contract;
  };

  it.each(cases)('%s, %s', (form, path, base) => {
    const known = (list: unknown[]) => readContract(contractWith(form, base, path, list)).isKnown;

    // контроль: повтор id, в том числе вместе с незнакомым ключом, читается
    expect(known([good('p', 'A'), good('p', 'B')])).toBe(true);

    for (const bad of [null, 'text', 5, [], good(undefined, 'X'), good(1, 'X'), good('', 'X')]) {
      expect(known([good('p', 'A'), bad, good('p', 'B')]), JSON.stringify(bad)).toBe(false);
    }
  });

  it('копия с частью без id меняется на том же месте, что и открытая запись', () => {
    const noId = parts('p:A p:B').map((part) => {
      delete part['id'];

      return part;
    });
    const doc = docOf({
      e1: [message('m1', 'Order', 'd', { payload: noId })],
      e2: [message('m2', 'Order', 'd', { payload: parts('p:A p:B') })],
    });
    const at2 = { edgeId: 'e2', contractId: 'm2', path: ['payload'], partId: 1 };
    const next = run(doc, (draft) => removeContractPart(draft, graph, at2));

    expect(at(next, 'e1')['payload']).toEqual([noId[0]]);
    expect(show(at(next, 'e2')['payload'])).toBe('p:A');
  });
});
