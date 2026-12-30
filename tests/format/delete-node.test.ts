// @vitest-environment node
// removing a node takes its links and their layout with it, plus the error codes of the schema operations
import { createDraft, finishDraft, produce } from 'immer';
import { describe, expect, it } from 'vitest';
import type { ModelOpErrorCode } from '@/common/types/model/operation-error';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { ModelError, addEdge, addNode, moveNodes, removeEdges, removeNodes } from '@/model/ops';
import { parseSchemaFile, serializeSchema } from '@/storage/serialization';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { ajvText, mustParseSchema, readFixture, selfLoopEdgeIds, subtreeOf } from './support';

function fullText() {
  return readFixture('good', 'chat-full.schema.json');
}

function full() {
  return mustParseSchema(fullText());
}

function ids(items: readonly { id: string }[]) {
  return items.map((item) => item.id);
}

/** No reference leads nowhere: ends of links and keys of the layout */
function expectConsistent(schema: SchemaFile): void {
  const nodeIds = new Set(ids(schema.nodes));
  const edgeIds = new Set(ids(schema.edges));

  for (const edge of schema.edges) {
    expect(nodeIds.has(edge.from.node)).toBe(true);
    expect(nodeIds.has(edge.to.node)).toBe(true);
  }

  expect(Object.keys(schema.layout.nodes).sort()).toEqual([...nodeIds].sort());
  expect(Object.keys(schema.layout.edges).sort()).toEqual([...edgeIds].sort());
}

function codeOf(act: () => unknown): ModelOpErrorCode {
  try {
    act();
  } catch (error) {
    expect(error).toBeInstanceOf(ModelError);

    return (error as ModelError).code;
  }

  throw new Error('operation did not throw');
}

describe('П6: удаление узла из примера из §6', () => {
  const overview = () => mustParseSchema(readFixture('good', 'chat-overview.schema.json'));

  it('удаление n_srv убирает узел, связь e_ws и обе записи раскладки', () => {
    const after = produce(overview(), (editedDraft) => removeNodes(editedDraft, ['n_srv']));

    expect(ids(after.nodes)).toEqual(['n_ui']);
    expect(after.edges).toEqual([]);
    expect(after.layout.nodes).toEqual({ n_ui: { x: 72, y: 268 } });
    expect(after.layout.edges).toEqual({});
  });

  it('удаление n_ui (начало связи) тоже убирает связь', () => {
    const after = produce(overview(), (editedDraft) => removeNodes(editedDraft, ['n_ui']));

    expect(ids(after.nodes)).toEqual(['n_srv']);
    expect(after.edges).toEqual([]);
    expect(after.layout.edges).toEqual({});
    expect(after.layout.nodes).toEqual({ n_srv: { x: 360, y: 268 } });
  });

  it('результат записывается в точности как файл, в котором сразу остался один узел', () => {
    const after = produce(overview(), (editedDraft) => removeNodes(editedDraft, ['n_srv']));
    const expected = `{
  "formatVersion": 1,
  "id": "sch_8fk2m1",
  "kind": "architecture",
  "name": "Обзор системы",
  "nodes": [
    {
      "id": "n_ui",
      "type": "client",
      "name": "Chat UI"
    }
  ],
  "edges": [],
  "layout": {
    "nodes": {
      "n_ui": {
        "x": 72,
        "y": 268
      }
    },
    "edges": {}
  }
}
`;

    expect(serializeSchema(after)).toBe(expected);
    expect(ajvText('schema', expected).isValid).toBe(true);
  });
});

describe('П6: узел с несколькими связями (chat-full)', () => {
  it('удаление n_chat убирает все 4 его связи в обоих направлениях и их раскладку', () => {
    const before = full();

    expect(
      before.edges.filter((edge) => edge.from.node === 'n_chat' || edge.to.node === 'n_chat'),
    ).toHaveLength(4);
    const after = produce(before, (editedDraft) => removeNodes(editedDraft, ['n_chat']));

    expect(ids(after.nodes)).toEqual([
      'n_client',
      'n_gw',
      'n_cache',
      'n_db',
      'n_queue',
      'n_push',
      'n_note',
    ]);
    expect(ids(after.edges)).toEqual(['e_http', 'e_gen']);
    expect(Object.keys(after.layout.nodes)).not.toContain('n_chat');
    expect(Object.keys(after.layout.edges).sort()).toEqual(['e_gen', 'e_http']);
    expectConsistent(after);
  });

  it('оставшиеся узлы, связи и раскладка равны исходным (ничего лишнего не тронуто)', () => {
    const before = full();
    const after = produce(before, (editedDraft) => removeNodes(editedDraft, ['n_chat']));

    for (const node of after.nodes) {
      expect(node).toEqual(before.nodes.find((schemaNode) => schemaNode.id === node.id));
    }

    for (const edge of after.edges) {
      expect(edge).toEqual(before.edges.find((schemaEdge) => schemaEdge.id === edge.id));
    }

    for (const [id, position] of Object.entries(after.layout.nodes)) {
      expect(position).toEqual(before.layout.nodes[id]);
    }

    for (const [id, value] of Object.entries(after.layout.edges)) {
      expect(value).toEqual(before.layout.edges[id]);
    }

    expect(after.id).toBe(before.id);
    expect(after.name).toBe(before.name);
  });

  it('удаление узла без связей (заметка) убирает только его и его позицию', () => {
    const before = full();
    const after = produce(before, (editedDraft) => removeNodes(editedDraft, ['n_note']));

    expect(after.nodes).toHaveLength(before.nodes.length - 1);
    expect(after.edges).toEqual(before.edges);
    expect(after.layout.edges).toEqual(before.layout.edges);
    expect(Object.keys(after.layout.nodes)).not.toContain('n_note');
    expectConsistent(after);
  });

  it('удаление двух узлов сразу; связь между ними учитывается один раз', () => {
    const after = produce(full(), (editedDraft) => removeNodes(editedDraft, ['n_queue', 'n_push']));

    expect(ids(after.nodes)).toEqual(['n_client', 'n_gw', 'n_chat', 'n_cache', 'n_db', 'n_note']);
    expect(ids(after.edges)).toEqual(['e_http', 'e_ws', 'e_grpc', 'e_data']);
    expectConsistent(after);
  });

  it('удаление всех узлов оставляет пустую, но корректную схему', () => {
    const before = full();
    const after = produce(before, (editedDraft) => removeNodes(editedDraft, ids(before.nodes)));

    expect(after.nodes).toEqual([]);
    expect(after.edges).toEqual([]);
    expect(after.layout.nodes).toEqual({});
    expect(after.layout.edges).toEqual({});
    expect(ajvText('schema', serializeSchema(after)).isValid).toBe(true);
  });

  it('путь связи в раскладке (waypoints) исчезает вместе со связью', () => {
    const before = full();

    expect(before.layout.edges.e_ws?.waypoints).toHaveLength(2);
    const after = produce(before, (editedDraft) => removeNodes(editedDraft, ['n_client']));

    expect(Object.keys(after.layout.edges)).not.toContain('e_ws');
    expect(serializeSchema(after)).not.toContain('"e_ws"');
  });

  it('результат проходит круг записи и Ajv', () => {
    const after = produce(full(), (editedDraft) => removeNodes(editedDraft, ['n_gw']));
    const text = serializeSchema(after);

    expect(serializeSchema(mustParseSchema(text))).toBe(text);
    expect(ajvText('schema', text).isValid).toBe(true);
  });

  it('порядок оставшихся узлов и связей не меняется, незнакомые поля уцелели', () => {
    const text = readFixture('good', 'unknown-fields.schema.json');
    const after = produce(mustParseSchema(text), (editedDraft) => {
      addNode(editedDraft, { id: 'n_c', type: 'cache', name: 'C', position: { x: 1, y: 1 } });
      removeNodes(editedDraft, ['n_b']);
    });

    expect(ids(after.nodes)).toEqual(['n_a', 'n_c']);
    expect(after.edges).toEqual([]);
    expect(after.nodes[0]!['x-color']).toBe('#ff0000');
    expect(after['x-owner']).toBe('qa');
    expect((after.layout as Record<string, unknown>)['x-grid']).toEqual({ size: 8, snap: true });
  });
});

describe('П6: отрицательные случаи и неизменность исходных данных', () => {
  it('несуществующий узел: ошибка not_found, схема не изменилась', () => {
    const before = full();
    const snapshot = structuredClone(before);

    expect(
      codeOf(() => produce(before, (editedDraft) => removeNodes(editedDraft, ['n_nowhere']))),
    ).toBe('not_found');
    expect(before).toEqual(snapshot);
  });

  it('все или ничего: один несуществующий id среди настоящих — черновик остался нетронутым', () => {
    const draft = createDraft(full());

    expect(() => removeNodes(draft, ['n_gw', 'n_nowhere'])).toThrow(ModelError);
    expect(serializeSchema(finishDraft(draft))).toBe(fullText());
  });

  it('исходная схема не мутируется удалением', () => {
    const before = full();
    const snapshot = structuredClone(before);

    produce(before, (editedDraft) => removeNodes(editedDraft, ['n_chat']));
    expect(before).toEqual(snapshot);
  });

  it('пустой список id ничего не меняет', () => {
    const before = full();
    const after = produce(before, (editedDraft) => removeNodes(editedDraft, []));

    expect(serializeSchema(after)).toBe(fullText());
  });

  it('повторный id в списке считается один раз', () => {
    const after = produce(full(), (editedDraft) => removeNodes(editedDraft, ['n_db', 'n_db']));

    expect(ids(after.nodes)).not.toContain('n_db');
    expectConsistent(after);
  });

  it('связи без узла не может остаться после цепочки операций: добавить, соединить, удалить', () => {
    const after = produce(full(), (editedDraft) => {
      addNode(editedDraft, { id: 'n_x', type: 'service', name: 'X', position: { x: 0, y: 0 } });
      addEdge(editedDraft, { id: 'e_x1', type: 'http', from: 'n_x', to: 'n_gw' });
      addEdge(editedDraft, { id: 'e_x2', type: 'grpc', from: 'n_db', to: 'n_x' });
      removeNodes(editedDraft, ['n_x']);
    });

    expect(serializeSchema(after)).toBe(fullText());
  });

  it('удаление связи убирает её раскладку, но оставляет узлы', () => {
    const before = full();
    const after = produce(before, (editedDraft) => removeEdges(editedDraft, ['e_ws']));

    expect(ids(after.edges)).toEqual(['e_http', 'e_grpc', 'e_data', 'e_async', 'e_gen']);
    expect(Object.keys(after.layout.edges)).not.toContain('e_ws');
    expect(after.nodes).toEqual(before.nodes);
    expect(after.layout.nodes).toEqual(before.layout.nodes);
    expect(
      codeOf(() => produce(before, (editedDraft) => removeEdges(editedDraft, ['e_nowhere']))),
    ).toBe('not_found');
  });
});

describe('П6: раскладка не переживает свой элемент и при чтении файла', () => {
  const orphaned = (patch: (editedDraft: RawRecord) => void): string => {
    const doc = JSON.parse(readFixture('good', 'chat-overview.schema.json')) as RawRecord;

    patch(doc);

    return JSON.stringify(doc);
  };

  it('позиция несуществующего узла: не пишется обратно, и об этом есть предупреждение', () => {
    const text = orphaned((editedDraft) => {
      subtreeOf(editedDraft, 'layout.nodes').n_ghost = { x: 1, y: 2 };
    });
    const result = parseSchemaFile(text);

    if (!result.ok) {
      throw new Error(`rejected: ${JSON.stringify(result.errors)}`);
    }

    expect(result.warnings.map((issue) => issue.path)).toContain('layout.nodes.n_ghost');
    expect(serializeSchema(result.data)).toBe(readFixture('good', 'chat-overview.schema.json'));
  });

  it('путь несуществующей связи: не пишется обратно, и об этом есть предупреждение', () => {
    const text = orphaned((editedDraft) => {
      subtreeOf(editedDraft, 'layout.edges').e_ghost = { waypoints: [] };
    });
    const result = parseSchemaFile(text);

    if (!result.ok) {
      throw new Error(`rejected: ${JSON.stringify(result.errors)}`);
    }

    expect(result.warnings.map((issue) => issue.path)).toContain('layout.edges.e_ghost');
    expect(serializeSchema(result.data)).toBe(readFixture('good', 'chat-overview.schema.json'));
  });
});

describe('Операции: коды ошибок публичного контракта (опора для П4 и П6)', () => {
  const schema = () => mustParseSchema(readFixture('good', 'chat-overview.schema.json'));
  const node = { id: 'n_new', type: 'cache', name: 'New', position: { x: 1, y: 2 } };

  it.each([
    ['NaN по x', { ...node, position: { x: Number.NaN, y: 0 } }],
    ['Infinity по y', { ...node, position: { x: 0, y: Number.POSITIVE_INFINITY } }],
    ['-Infinity', { ...node, position: { x: Number.NEGATIVE_INFINITY, y: 0 } }],
  ])('addNode: позиция %s отклонена кодом invalid_position', (_label, args) => {
    expect(codeOf(() => produce(schema(), (editedDraft) => addNode(editedDraft, args)))).toBe(
      'invalid_position',
    );
  });

  it.each([
    ['пустой id', ''],
    ['служебный __proto__', '__proto__'],
  ])('addNode: %s отклонён кодом invalid_id', (_label, id) => {
    expect(
      codeOf(() => produce(schema(), (editedDraft) => addNode(editedDraft, { ...node, id }))),
    ).toBe('invalid_id');
  });

  it('addNode: повтор id узла — duplicate_id', () => {
    expect(
      codeOf(() =>
        produce(schema(), (editedDraft) => addNode(editedDraft, { ...node, id: 'n_ui' })),
      ),
    ).toBe('duplicate_id');
  });

  it('addNode: пустое имя — empty_name', () => {
    expect(
      codeOf(() =>
        produce(schema(), (editedDraft) => addNode(editedDraft, { ...node, name: '   ' })),
      ),
    ).toBe('empty_name');
  });

  it('addEdge: узла нет — unknown_node, и «сироты» в схеме не появляется', () => {
    const before = schema();

    expect(
      codeOf(() =>
        produce(before, (editedDraft) =>
          addEdge(editedDraft, { id: 'e_new', type: 'http', from: 'n_ui', to: 'n_ghost' }),
        ),
      ),
    ).toBe('unknown_node');
    expect(
      codeOf(() =>
        produce(before, (editedDraft) =>
          addEdge(editedDraft, { id: 'e_new', type: 'http', from: 'n_ghost', to: 'n_ui' }),
        ),
      ),
    ).toBe('unknown_node');
    expect(before.edges).toHaveLength(1);
  });

  it('addEdge: связь узла с самим собой принимается (SSD-89, §6 п.9): оба конца — один узел, раскладка и Ajv в порядке', () => {
    const after = produce(schema(), (editedDraft) =>
      addEdge(editedDraft, { id: 'e_new', type: 'async', from: 'n_ui', to: 'n_ui' }),
    );
    const added = after.edges.find((edge) => edge.id === 'e_new');

    expect(added).toBeDefined();
    expect(added!.from.node).toBe('n_ui');
    expect(added!.to.node).toBe('n_ui');
    expect(added!.type).toBe('async');
    expect(after.edges).toHaveLength(2);
    expect(after.layout.edges.e_new).toEqual({ waypoints: [] });
    expectConsistent(after);
    const text = serializeSchema(after);

    expect(ajvText('schema', text).isValid).toBe(true);
    expect(serializeSchema(mustParseSchema(text))).toBe(text);
    expect(selfLoopEdgeIds(text)).toEqual(['e_new']);
  });

  it('addEdge при from === to: прежние отказы остаются (занятый id, пустой id, неизвестный узел)', () => {
    const loop = (id: string, node: string) =>
      produce(schema(), (editedDraft) =>
        addEdge(editedDraft, { id, type: 'http', from: node, to: node }),
      );

    expect(codeOf(() => loop('e_ws', 'n_ui'))).toBe('duplicate_id');
    expect(codeOf(() => loop('', 'n_ui'))).toBe('invalid_id');
    expect(codeOf(() => loop('__proto__', 'n_ui'))).toBe('invalid_id');
    expect(codeOf(() => loop('n_ui', 'n_ui'))).toBe('duplicate_id'); // A link id cannot repeat a node id
    expect(codeOf(() => loop('e_new', 'n_ghost'))).toBe('unknown_node');
    const before = schema();
    const draft = createDraft(before);

    expect(() =>
      addEdge(draft, { id: 'e_new', type: 'http', from: 'n_ghost', to: 'n_ghost' }),
    ).toThrow(ModelError);
    expect(serializeSchema(finishDraft(draft))).toBe(
      readFixture('good', 'chat-overview.schema.json'),
    ); // No orphan appeared
  });

  it('T9.3: удаление узла убирает его связь с самим собой вместе с раскладкой; чужие остаются', () => {
    const loopSchema = () => mustParseSchema(readFixture('good', 'self-loop.schema.json'));

    expect(ids(loopSchema().edges)).toEqual(['e_retry', 'e_pull']);
    // Removing n_queue takes e_pull and leaves the loop on n_worker
    const keepLoop = produce(loopSchema(), (editedDraft) => removeNodes(editedDraft, ['n_queue']));

    expect(ids(keepLoop.edges)).toEqual(['e_retry']);
    expectConsistent(keepLoop);
    // Removing n_worker takes the loop and e_pull, with the layout of both
    const noEdges = produce(loopSchema(), (editedDraft) => removeNodes(editedDraft, ['n_worker']));

    expect(noEdges.edges).toEqual([]);
    expect(ids(noEdges.nodes)).toEqual(['n_queue']);
    expectConsistent(noEdges);
    expect(Object.keys(noEdges.layout.edges)).toEqual([]);
    // `removeEdges` takes the loop only
    const noLoop = produce(loopSchema(), (editedDraft) => removeEdges(editedDraft, ['e_retry']));

    expect(ids(noLoop.edges)).toEqual(['e_pull']);
    expectConsistent(noLoop);
  });

  it('addEdge: повтор id связи — duplicate_id; пустой id — invalid_id', () => {
    expect(
      codeOf(() =>
        produce(schema(), (editedDraft) =>
          addEdge(editedDraft, { id: 'e_ws', type: 'http', from: 'n_ui', to: 'n_srv' }),
        ),
      ),
    ).toBe('duplicate_id');
    expect(
      codeOf(() =>
        produce(schema(), (editedDraft) =>
          addEdge(editedDraft, { id: '', type: 'http', from: 'n_ui', to: 'n_srv' }),
        ),
      ),
    ).toBe('invalid_id');
  });

  it('moveNodes: неверная позиция — invalid_position, несуществующий узел — not_found', () => {
    const before = schema();

    expect(
      codeOf(() =>
        produce(before, (editedDraft) =>
          moveNodes(editedDraft, [{ id: 'n_ui', x: 1, y: Number.NaN }]),
        ),
      ),
    ).toBe('invalid_position');
    expect(
      codeOf(() =>
        produce(before, (editedDraft) => moveNodes(editedDraft, [{ id: 'n_zz', x: 1, y: 1 }])),
      ),
    ).toBe('not_found');
  });

  it('moveNodes: всё или ничего — первая допустимая правка не остаётся, если вторая отклонена', () => {
    const draft = createDraft(schema());

    expect(() =>
      moveNodes(draft, [
        { id: 'n_ui', x: 500, y: 500 },
        { id: 'n_srv', x: Number.NaN, y: 0 },
      ]),
    ).toThrow(ModelError);
    expect(finishDraft(draft).layout.nodes.n_ui).toEqual({ x: 72, y: 268 });
  });

  it('addNode и addEdge: отклонённая операция ничего не пишет в черновик', () => {
    const draft = createDraft(schema());

    expect(() => addNode(draft, { ...node, id: 'n_ui' })).toThrow(ModelError);
    expect(() =>
      addEdge(draft, { id: 'e_new', type: 'http', from: 'n_ui', to: 'n_ghost' }),
    ).toThrow(ModelError);
    expect(serializeSchema(finishDraft(draft))).toBe(
      readFixture('good', 'chat-overview.schema.json'),
    );
  });

  it('успешные операции дают схему, которая проходит Ajv и круг записи', () => {
    const after = produce(schema(), (editedDraft) => {
      addNode(editedDraft, node);
      addEdge(editedDraft, { id: 'e_new', type: 'async', from: 'n_srv', to: 'n_new' });
      moveNodes(editedDraft, [{ id: 'n_new', x: 640, y: 120 }]);
    });
    const text = serializeSchema(after);

    expect(ajvText('schema', text).isValid).toBe(true);
    expect(serializeSchema(mustParseSchema(text))).toBe(text);
    expect(after.layout.nodes.n_new).toEqual({ x: 640, y: 120 });
  });
});
