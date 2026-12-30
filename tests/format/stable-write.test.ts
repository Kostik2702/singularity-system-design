// @vitest-environment node
// П7 «запись стабильна: одинаковая модель даёт одинаковые байты независимо от порядка операций,
// которыми она получена» (docs/test-plan.md §5; спецификация §6, принцип 7: «фиксированный порядок
// ключей и элементов»). Решение лида от 2026-12-06 по Q1: порядок узлов и связей — часть модели.
import { produce, type Draft } from 'immer';
import { describe, expect, it } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import {
  addEdge,
  addNode,
  moveNodes,
  removeEdges,
  removeNodes,
  renameSchema,
  updateEdge,
  updateNode,
} from '@/model/ops';
import { serializeSchema } from '@/storage/serialization';
import {
  GOOD_SCHEMAS,
  mustParseSchema,
  readFixture,
  reverseKeys,
  seeded,
  shuffleKeys,
  shuffled,
} from './support';

function fullText() {
  return readFixture('good', 'chat-full.schema.json');
}

function full() {
  return mustParseSchema(fullText());
}

type Op = (draft: Draft<SchemaFile>) => void;

function apply(base: SchemaFile, ops: readonly Op[]): string {
  return serializeSchema(
    produce(base, (draft) => {
      for (const op of ops) {
        op(draft);
      }
    }),
  );
}

describe('П7: порядок ключей во входном файле не влияет на запись', () => {
  it.each(GOOD_SCHEMAS)('%s: ключи в обратном порядке', (name) => {
    const text = readFixture('good', name);
    const reversed = JSON.stringify(reverseKeys(JSON.parse(text)), null, 2);

    expect(serializeSchema(mustParseSchema(reversed))).toBe(text);
  });

  it.each(GOOD_SCHEMAS)('%s: 20 случайных порядков ключей (зерно зафиксировано)', (name) => {
    const text = readFixture('good', name);
    const value: unknown = JSON.parse(text);
    const nextRandom = seeded(20261206);

    for (let i = 0; i < 20; i += 1) {
      const variant = JSON.stringify(shuffleKeys(value, nextRandom));

      expect(serializeSchema(mustParseSchema(variant))).toBe(text);
    }
  });

  it('порядок ключей в самом объекте модели (без разбора) тоже не влияет на запись', () => {
    const model = full();
    const reversed = reverseKeys(model) as SchemaFile;

    expect(Object.keys(reversed)).not.toEqual(Object.keys(model));
    expect(serializeSchema(reversed)).toBe(fullText());
  });

  it('незнакомые поля пишутся после известных и по возрастанию кодовых единиц, а не в порядке вставки', () => {
    const doc = JSON.parse(readFixture('good', 'unknown-fields.schema.json')) as Record<
      string,
      unknown
    >;
    const out = serializeSchema(mustParseSchema(JSON.stringify(reverseKeys(doc))));
    const keys = Object.keys(JSON.parse(out) as object);

    expect(keys).toEqual([
      'formatVersion',
      'id',
      'kind',
      'name',
      'nodes',
      'edges',
      'layout',
      'Alpha',
      'x-future',
      'x-owner',
    ]);
  });

  it('props узла пишутся в порядке ключей, не зависящем от порядка вставки', () => {
    const first = produce(full(), (draft) =>
      updateNode(draft, 'n_db', { props: { b: 1, a: 2, Я: 3, Z: 4 } }),
    );
    const second = produce(full(), (draft) =>
      updateNode(draft, 'n_db', { props: { Z: 4, Я: 3, a: 2, b: 1 } }),
    );

    expect(serializeSchema(first)).toBe(serializeSchema(second));
    const props = (
      JSON.parse(serializeSchema(first)) as { nodes: { id: string; props: object }[] }
    ).nodes.find((node) => node.id === 'n_db')!.props;

    expect(Object.keys(props)).toEqual(['Z', 'a', 'b', 'Я']);
  });
});

describe('П7: одна и та же модель, полученная разным порядком операций, даёт одни байты', () => {
  // Правки без изменения состава и порядка элементов: независимы друг от друга.
  const independent: Op[] = [
    (draft) => renameSchema(draft, 'Переименована'),
    (draft) => updateNode(draft, 'n_gw', { name: 'Edge Gateway', description: 'Точка входа' }),
    (draft) => updateNode(draft, 'n_db', { props: { engine: 'pg', tech: 'PostgreSQL' } }),
    (draft) => moveNodes(draft, [{ id: 'n_chat', x: 520, y: 300 }]),
    (draft) => moveNodes(draft, [{ id: 'n_cache', x: 11, y: 22 }]),
    (draft) => updateEdge(draft, 'e_http', { name: 'Sign in', type: 'grpc' }),
    (draft) => updateEdge(draft, 'e_gen', { description: 'Отправка в провайдера' }),
  ];

  it('все перестановки четырёх правок дают одни байты', () => {
    const four = independent.slice(0, 4);
    const permutations: Op[][] = [];
    const permute = (rest: Op[], taken: Op[]) => {
      if (rest.length === 0) {
        return void permutations.push(taken);
      }

      rest.forEach((op, i) => permute([...rest.slice(0, i), ...rest.slice(i + 1)], [...taken, op]));
    };

    permute(four, []);
    expect(permutations).toHaveLength(24);
    const outputs = new Set(permutations.map((ops) => apply(full(), ops)));

    expect(outputs.size).toBe(1);
    expect(outputs.has(fullText())).toBe(false);
  });

  it('20 случайных порядков семи правок (зерно зафиксировано) дают одни байты', () => {
    const nextRandom = seeded(7);
    const outputs = new Set<string>();

    for (let i = 0; i < 20; i += 1) {
      outputs.add(apply(full(), shuffled(independent, nextRandom)));
    }

    expect(outputs.size).toBe(1);
  });

  it('объединение правок по-разному: одним вызовом moveNodes или двумя — те же байты', () => {
    const one = apply(full(), [
      (draft) =>
        moveNodes(draft, [
          { id: 'n_chat', x: 520, y: 300 },
          { id: 'n_cache', x: 11, y: 22 },
        ]),
    ]);
    const two = apply(full(), [
      (draft) => moveNodes(draft, [{ id: 'n_cache', x: 11, y: 22 }]),
      (draft) => moveNodes(draft, [{ id: 'n_chat', x: 520, y: 300 }]),
    ]);

    expect(one).toBe(two);
  });

  it('окольный путь: добавить и удалить лишнее — те же байты, что и без них, байт в байт с эталоном', () => {
    const detour = apply(full(), [
      (draft) =>
        addNode(draft, { id: 'n_tmp', type: 'queue', name: 'Tmp', position: { x: 3, y: 4 } }),
      (draft) => addEdge(draft, { id: 'e_tmp', type: 'async', from: 'n_tmp', to: 'n_db' }),
      (draft) => updateNode(draft, 'n_tmp', { description: 'временный', props: { a: 1 } }),
      (draft) => removeEdges(draft, ['e_tmp']),
      (draft) => removeNodes(draft, ['n_tmp']),
    ]);

    expect(detour).toBe(fullText());
  });

  it('окольный путь: переименовать и вернуть, сдвинуть и вернуть — те же байты', () => {
    const detour = apply(full(), [
      (draft) => renameSchema(draft, 'Другое'),
      (draft) => moveNodes(draft, [{ id: 'n_gw', x: 1, y: 1 }]),
      (draft) => renameSchema(draft, 'Chat: message exchange'),
      (draft) => moveNodes(draft, [{ id: 'n_gw', x: 288, y: 268 }]),
    ]);

    expect(detour).toBe(fullText());
  });

  it('удаление узла после правок и правки после удаления: те же байты', () => {
    const edit: Op = (draft) => updateNode(draft, 'n_gw', { name: 'GW2' });
    const remove: Op = (draft) => removeNodes(draft, ['n_push']);

    expect(apply(full(), [edit, remove])).toBe(apply(full(), [remove, edit]));
  });

  it('ссылочная устойчивость: повторная запись той же модели даёт те же байты', () => {
    const model = full();

    expect(serializeSchema(model)).toBe(serializeSchema(model));
    expect(serializeSchema(structuredClone(model))).toBe(serializeSchema(model));
  });
});

describe('П7: одна итоговая модель, разные цепочки операций (решение лида от 2026-12-06 по Q1)', () => {
  // Порядок узлов и связей в массивах — часть модели (§6 принцип 7), поэтому «одинаковая модель» —
  // это те же узлы и связи В ТОМ ЖЕ ПОРЯДКЕ с теми же полями и позициями. Цепочки разные, итог один.
  const base = () => mustParseSchema(readFixture('good', 'minimal.schema.json'));

  // Эталон, написанный руками: узлы A,B,C, связи e_1,e_2, у A описание, у C props, у e_2 имя.
  const expected = `{
  "formatVersion": 1,
  "id": "sch_min001",
  "kind": "architecture",
  "name": "Empty",
  "nodes": [
    {
      "id": "n_a",
      "type": "client",
      "name": "A",
      "description": "первый"
    },
    {
      "id": "n_b",
      "type": "service",
      "name": "B"
    },
    {
      "id": "n_c",
      "type": "database",
      "name": "C",
      "props": {
        "a": 1,
        "b": 2
      }
    }
  ],
  "edges": [
    {
      "id": "e_1",
      "type": "http",
      "from": {
        "node": "n_a"
      },
      "to": {
        "node": "n_b"
      }
    },
    {
      "id": "e_2",
      "type": "data",
      "from": {
        "node": "n_b"
      },
      "to": {
        "node": "n_c"
      },
      "name": "запись"
    }
  ],
  "layout": {
    "nodes": {
      "n_a": {
        "x": 10,
        "y": 10
      },
      "n_b": {
        "x": 20,
        "y": 20
      },
      "n_c": {
        "x": 30,
        "y": 30
      }
    },
    "edges": {
      "e_1": {
        "waypoints": []
      },
      "e_2": {
        "waypoints": []
      }
    }
  }
}
`;

  const addNodeA: Op = (draft) =>
    addNode(draft, { id: 'n_a', type: 'client', name: 'A', position: { x: 10, y: 10 } });
  const addNodeB: Op = (draft) =>
    addNode(draft, { id: 'n_b', type: 'service', name: 'B', position: { x: 20, y: 20 } });
  const addNodeC: Op = (draft) =>
    addNode(draft, { id: 'n_c', type: 'database', name: 'C', position: { x: 30, y: 30 } });
  const addE1: Op = (draft) => addEdge(draft, { id: 'e_1', type: 'http', from: 'n_a', to: 'n_b' });
  const addE2: Op = (draft) => addEdge(draft, { id: 'e_2', type: 'data', from: 'n_b', to: 'n_c' });
  const descriptionOfNodeA: Op = (draft) => updateNode(draft, 'n_a', { description: 'первый' });
  const propsOfNodeC: Op = (draft) => updateNode(draft, 'n_c', { props: { a: 1, b: 2 } });
  const nameE2: Op = (draft) => updateEdge(draft, 'e_2', { name: 'запись' });

  const chains: Record<string, Op[]> = {
    'прямая цепочка': [
      addNodeA,
      addNodeB,
      addNodeC,
      addE1,
      addE2,
      descriptionOfNodeA,
      propsOfNodeC,
      nameE2,
    ],
    'поля сразу после каждого добавления, props с ключами в другом порядке': [
      addNodeA,
      descriptionOfNodeA,
      addNodeB,
      addNodeC,
      (draft) => updateNode(draft, 'n_c', { props: { b: 2, a: 1 } }),
      addE1,
      addE2,
      nameE2,
    ],
    'добавить лишний узел между A и B и удалить его': [
      addNodeA,
      (draft) => addNode(draft, { id: 'n_x', type: 'cache', name: 'X', position: { x: 1, y: 2 } }),
      addNodeB,
      (draft) => removeNodes(draft, ['n_x']),
      addNodeC,
      addE1,
      addE2,
      descriptionOfNodeA,
      propsOfNodeC,
      nameE2,
    ],
    'позиции заданы сдвигом после добавления в других местах': [
      (draft) => addNode(draft, { id: 'n_a', type: 'client', name: 'A', position: { x: 0, y: 0 } }),
      (draft) =>
        addNode(draft, { id: 'n_b', type: 'service', name: 'B', position: { x: 0, y: 0 } }),
      (draft) =>
        addNode(draft, { id: 'n_c', type: 'database', name: 'C', position: { x: 0, y: 0 } }),
      (draft) => moveNodes(draft, [{ id: 'n_c', x: 30, y: 30 }]),
      (draft) => moveNodes(draft, [{ id: 'n_a', x: 10, y: 10 }]),
      (draft) => moveNodes(draft, [{ id: 'n_b', x: 20, y: 20 }]),
      addE1,
      addE2,
      nameE2,
      descriptionOfNodeA,
      propsOfNodeC,
    ],
    'связь добавлена, удалена и добавлена заново с тем же id': [
      addNodeA,
      addNodeB,
      addNodeC,
      addE1,
      addE2,
      (draft) => removeEdges(draft, ['e_2']),
      addE2,
      nameE2,
      descriptionOfNodeA,
      propsOfNodeC,
    ],
    'имя и тип узла менялись и вернулись': [
      addNodeA,
      addNodeB,
      addNodeC,
      (draft) => updateNode(draft, 'n_b', { name: 'Временное', type: 'queue' }),
      (draft) => updateNode(draft, 'n_b', { name: 'B', type: 'service' }),
      addE1,
      addE2,
      propsOfNodeC,
      nameE2,
      descriptionOfNodeA,
    ],
  };

  it.each(Object.keys(chains))('%s: байты равны эталону, написанному руками', (title) => {
    expect(apply(base(), chains[title]!)).toBe(expected);
  });

  it('все цепочки дают одинаковые байты между собой', () => {
    const outputs = new Set(Object.values(chains).map((ops) => apply(base(), ops)));

    expect(Object.keys(chains).length).toBeGreaterThanOrEqual(6);
    expect(outputs.size).toBe(1);
  });

  it('удалённая и добавленная заново связь стоит в конце массива: другой порядок — другая модель', () => {
    const addedAgainE1 = apply(base(), [
      addNodeA,
      addNodeB,
      addNodeC,
      addE1,
      addE2,
      (draft) => removeEdges(draft, ['e_1']),
      addE1,
      descriptionOfNodeA,
      propsOfNodeC,
      nameE2,
    ]);

    expect(addedAgainE1).not.toBe(expected);
    const ids = (JSON.parse(addedAgainE1) as { edges: { id: string }[] }).edges.map(
      (edge) => edge.id,
    );

    expect(ids).toEqual(['e_2', 'e_1']);
  });
});

describe('П7: порядок элементов сохраняется (решение лида от 2026-12-06 по Q1)', () => {
  const nodeIds = (text: string): string[] =>
    (JSON.parse(text) as { nodes: { id: string }[] }).nodes.map((node) => node.id);
  const edgeIds = (text: string): string[] =>
    (JSON.parse(text) as { edges: { id: string }[] }).edges.map((edge) => edge.id);

  const order = (nodes: string[], edges: string[]): string =>
    apply(mustParseSchema(readFixture('good', 'minimal.schema.json')), [
      ...nodes.map(
        (id, i): Op =>
          (draft) =>
            addNode(draft, { id, type: 'service', name: id, position: { x: i, y: i } }),
      ),
      ...edges.map(
        (id, i): Op =>
          (draft) =>
            addEdge(draft, { id, type: 'http', from: nodes[i]!, to: nodes[i + 1]! }),
      ),
    ]);

  it('узлы, добавленные как C,B,A, записаны как C,B,A и остаются так после круга записать → прочитать', () => {
    const written = order(['n_c', 'n_b', 'n_a'], ['e_2', 'e_1']);

    expect(nodeIds(written)).toEqual(['n_c', 'n_b', 'n_a']);
    expect(edgeIds(written)).toEqual(['e_2', 'e_1']);

    const reread = serializeSchema(mustParseSchema(written));

    expect(reread).toBe(written);
    expect(nodeIds(reread)).toEqual(['n_c', 'n_b', 'n_a']);
    expect(edgeIds(reread)).toEqual(['e_2', 'e_1']);
  });

  it('A,B,C и C,B,A — разные модели: байты разные, каждая стабильна по кругу', () => {
    const abc = order(['n_a', 'n_b', 'n_c'], ['e_1', 'e_2']);
    const cba = order(['n_c', 'n_b', 'n_a'], ['e_1', 'e_2']);

    expect(nodeIds(abc)).toEqual(['n_a', 'n_b', 'n_c']);
    expect(abc).not.toBe(cba);

    for (const text of [abc, cba]) {
      expect(serializeSchema(mustParseSchema(text))).toBe(text);
    }
  });

  it('порядок связей тоже часть модели: e_1,e_2 и e_2,e_1 — разные байты', () => {
    const nodes = ['n_a', 'n_b', 'n_c'];
    const add = (first: 'e_1' | 'e_2'): string =>
      apply(mustParseSchema(readFixture('good', 'minimal.schema.json')), [
        ...nodes.map(
          (id, i): Op =>
            (draft) =>
              addNode(draft, { id, type: 'service', name: id, position: { x: i, y: i } }),
        ),
        ...(first === 'e_1' ? ['e_1', 'e_2'] : ['e_2', 'e_1']).map(
          (id): Op =>
            (draft) =>
              addEdge(
                draft,
                id === 'e_1'
                  ? { id, type: 'http', from: 'n_a', to: 'n_b' }
                  : { id, type: 'http', from: 'n_b', to: 'n_c' },
              ),
        ),
      ]);

    expect(edgeIds(add('e_1'))).toEqual(['e_1', 'e_2']);
    expect(edgeIds(add('e_2'))).toEqual(['e_2', 'e_1']);
    expect(add('e_1')).not.toBe(add('e_2'));
  });
});

describe('П7: контроль — разные модели дают разные байты', () => {
  it('сдвиг на единицу, другое имя, другой тип связи, другой props — каждый меняет запись', () => {
    const base = serializeSchema(full());
    const variants = [
      apply(full(), [(draft) => moveNodes(draft, [{ id: 'n_db', x: 721, y: 268 }])]),
      apply(full(), [(draft) => updateNode(draft, 'n_db', { name: 'Message Store 2' })]),
      apply(full(), [(draft) => updateEdge(draft, 'e_data', { type: 'http' })]),
      apply(full(), [(draft) => updateNode(draft, 'n_db', { props: { tech: 'MySQL' } })]),
      apply(full(), [(draft) => removeNodes(draft, ['n_note'])]),
    ];

    for (const variant of variants) {
      expect(variant).not.toBe(base);
    }

    expect(new Set([base, ...variants]).size).toBe(variants.length + 1);
  });
});
