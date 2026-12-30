// @vitest-environment node
// SSD-175: изломы связей (layout.edges[id].waypoints) и незнакомые поля записи раскладки связи проходят
// круг «прочитать → записать» байт в байт; formatVersion остаётся 1 (спецификация §6, принципы 4 и 7).
// Эталон edge-waypoints.schema.json написан руками: порядок ключей записи — waypoints, затем незнакомые
// по возрастанию кодовых единиц UTF-16 (не кодовых точек).
import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import { addEdge, addNode, setEdgeWaypoints } from '@/model/ops';
import { parseSchemaFile, serializeSchema } from '@/storage/serialization';
import {
  appErrors,
  at,
  mustParseSchema,
  readFixture,
  reverseKeys,
  seeded,
  shuffleKeys,
  subtreeOf,
  type Doc,
} from './support';

const NAME = 'edge-waypoints.schema.json';

function text() {
  return readFixture('good', NAME);
}

function model() {
  return mustParseSchema(text());
}

function edgeRecord(out: unknown, id: string): Doc {
  return subtreeOf(out, `layout.edges.${id}`);
}

describe('SSD-175: файл с изломами и незнакомыми полями layout.edges', () => {
  it('круг прочитать → записать даёт те же байты, formatVersion остаётся 1', () => {
    const out = serializeSchema(model());

    expect(out).toBe(text());
    expect(out.startsWith('{\n  "formatVersion": 1,\n')).toBe(true);
  });

  it('второй круг тоже даёт те же байты', () => {
    const once = serializeSchema(model());

    expect(serializeSchema(mustParseSchema(once))).toBe(text());
  });

  it('в записи связи: waypoints первым, незнакомые по кодовым единицам (U+D83D раньше U+FF5E)', () => {
    const out: unknown = JSON.parse(serializeSchema(model()));

    expect(Object.keys(edgeRecord(out, 'e_1'))).toEqual([
      'waypoints',
      'Z-top',
      '_private',
      'x-meta',
      'x-style',
      'я',
      '😀',
      '～',
    ]);
    // порядок по кодовым точкам был бы другим: U+FF5E раньше U+1F600
    expect('～'.codePointAt(0)!).toBeLessThan('😀'.codePointAt(0)!);
  });

  it('изломы и их порядок, дробные и малые числа, незнакомые поля излома и записи — в разобранной модели', () => {
    const parsed = model();

    expect(at(parsed, 'layout.edges.e_1.waypoints.1.y')).toBe(-150.5);
    expect(at(parsed, 'layout.edges.e_1.waypoints.2.x')).toBe(0.1 + 0.2);
    expect(at(parsed, 'layout.edges.e_1.waypoints.2.y')).toBe(1e-7);
    expect(at(parsed, 'layout.edges.e_1.x-meta.color')).toBe('#336699');
    expect(at(parsed, 'layout.edges.e_1.😀')).toContain('surrogate');
    expect(at(parsed, 'layout.edges.e_4.waypoints.0.x-kind')).toBe('bend');
    expect(at(parsed, 'layout.edges.e_4.waypoints.0.x-locked')).toBe(false);
    expect(at(parsed, 'layout.edges.e_4.x-routing.mode')).toBe('orthogonal');
    expect(at(parsed, 'layout.edges.e_2.waypoints')).toEqual([]);
    expect(at(parsed, 'layout.edges.e_2.x-style')).toBe('kept although there are no bends');
  });

  it('запись без изломов остаётся записью `{ waypoints: [] }`', () => {
    const out: unknown = JSON.parse(serializeSchema(model()));

    expect(edgeRecord(out, 'e_3')).toEqual({ waypoints: [] });
    expect(Object.keys(edgeRecord(out, 'e_3'))).toEqual(['waypoints']);
  });
});

describe('SSD-175: любой порядок ключей на входе даёт те же байты', () => {
  it('обратный порядок ключей на всех уровнях', () => {
    const reversed = JSON.stringify(reverseKeys(JSON.parse(text())), null, 2);

    expect(reversed).not.toBe(text());
    expect(serializeSchema(mustParseSchema(reversed))).toBe(text());
  });

  it('50 случайных порядков (зерно зафиксировано), в том числе в записи связи и в изломе', () => {
    const value: unknown = JSON.parse(text());
    const nextRandom = seeded(175);
    const seen = new Set<string>();

    for (let i = 0; i < 50; i += 1) {
      const variant = JSON.stringify(shuffleKeys(value, nextRandom));

      seen.add(variant);
      expect(serializeSchema(mustParseSchema(variant))).toBe(text());
    }

    expect(seen.size).toBeGreaterThan(40);
  });

  it('вручную перепутанная запись: незнакомые ключи до waypoints, не по возрастанию', () => {
    const doc = JSON.parse(text()) as { layout: { edges: Record<string, Doc> } };
    const e1 = doc.layout.edges.e_1!;

    doc.layout.edges.e_1 = { '～': e1['～'], 'x-style': e1['x-style'], waypoints: e1.waypoints };
    const out: unknown = JSON.parse(serializeSchema(mustParseSchema(JSON.stringify(doc))));

    expect(Object.keys(edgeRecord(out, 'e_1'))).toEqual(['waypoints', 'x-style', '～']);
  });
});

describe('SSD-175: правка изломов операцией модели не трогает незнакомые поля записи', () => {
  const after = (edgeId: string, points: { x: number; y: number }[]) =>
    produce(model(), (draft) => setEdgeWaypoints(draft, edgeId, points));

  it('новые изломы заменяют старые, незнакомые поля записи и порядок ключей те же; круг стабилен', () => {
    const next = after('e_1', [
      { x: 5, y: 6 },
      { x: 7, y: 8 },
    ]);
    const out = serializeSchema(next);
    const parsed: unknown = JSON.parse(out);

    expect(at(parsed, 'layout.edges.e_1.waypoints')).toEqual([
      { x: 5, y: 6 },
      { x: 7, y: 8 },
    ]);
    expect(Object.keys(edgeRecord(parsed, 'e_1'))).toEqual(
      Object.keys(edgeRecord(JSON.parse(text()), 'e_1')),
    );
    expect(out).not.toBe(text());
    expect(serializeSchema(mustParseSchema(out))).toBe(out);
    // остальные записи байт в байт те же
    expect(edgeRecord(parsed, 'e_4')).toEqual(edgeRecord(JSON.parse(text()), 'e_4'));
  });

  it('пустой список изломов оставляет запись с `waypoints: []` и незнакомыми полями', () => {
    const out: unknown = JSON.parse(serializeSchema(after('e_4', [])));

    expect(edgeRecord(out, 'e_4')).toEqual({
      waypoints: [],
      'x-routing': { mode: 'orthogonal' },
    });
  });

  it('возврат к прежним изломам даёт исходные байты', () => {
    const moved = after('e_1', [{ x: 1, y: 1 }]);
    const back = produce(moved, (draft) =>
      setEdgeWaypoints(draft, 'e_1', [
        { x: 200, y: 0 },
        { x: 200, y: -150.5 },
        { x: 0.1 + 0.2, y: 1e-7 },
      ]),
    );

    expect(serializeSchema(moved)).not.toBe(text());
    expect(serializeSchema(back)).toBe(text());
  });

  it('связь, добавленная операцией, пишется как `{ waypoints: [] }`, как и раньше', () => {
    const next = produce(model(), (draft) => {
      addNode(draft, { id: 'n_d', type: 'cache', name: 'D', position: { x: 1, y: 2 } });
      addEdge(draft, { id: 'e_5', type: 'http', from: 'n_a', to: 'n_d' });
    });
    const out: unknown = JSON.parse(serializeSchema(next));

    expect(edgeRecord(out, 'e_5')).toEqual({ waypoints: [] });
    expect(Object.keys(subtreeOf(out, 'layout.edges'))).toEqual([
      'e_1',
      'e_2',
      'e_3',
      'e_4',
      'e_5',
    ]);
  });
});

describe('SSD-175: негативы — потеря или порча изломов видна байтами и разбором', () => {
  it('удалённое незнакомое поле записи меняет байты (круг не «прощает» потерю)', () => {
    const doc = JSON.parse(text()) as { layout: { edges: Record<string, Doc> } };

    delete doc.layout.edges.e_1!['x-style'];
    expect(serializeSchema(mustParseSchema(JSON.stringify(doc)))).not.toBe(text());
  });

  it('другой порядок изломов — другие байты: порядок точек часть данных', () => {
    const doc = JSON.parse(text()) as {
      layout: { edges: Record<string, { waypoints: unknown[] }> };
    };

    doc.layout.edges.e_1!.waypoints.reverse();
    expect(serializeSchema(mustParseSchema(JSON.stringify(doc)))).not.toBe(text());
  });

  it('излом с нечисловой координатой отклоняется разбором и называет путь', () => {
    const doc = JSON.parse(text()) as {
      layout: { edges: Record<string, { waypoints: Record<string, unknown>[] }> };
    };

    doc.layout.edges.e_1!.waypoints[0]!.x = '200';
    const errors = appErrors('schema', JSON.stringify(doc));

    expect(errors[0]?.code).toBe('invalid_shape');
    expect(errors[0]?.path).toBe('layout.edges.e_1.waypoints[0].x');
  });

  it('waypoints не массив отклоняется разбором', () => {
    const doc = JSON.parse(text()) as { layout: { edges: Record<string, Doc> } };

    doc.layout.edges.e_2!.waypoints = {};
    const result = parseSchemaFile(JSON.stringify(doc));

    expect(result.ok).toBe(false);
  });

  it('запись без waypoints отклоняется, незнакомые поля её не заменяют', () => {
    const doc = JSON.parse(text()) as { layout: { edges: Record<string, Doc> } };

    delete doc.layout.edges.e_2!.waypoints;
    const errors = appErrors('schema', JSON.stringify(doc));

    expect(errors[0]?.path).toBe('layout.edges.e_2.waypoints');
  });

  it('formatVersion 2 с теми же изломами отклоняется как более новый', () => {
    const doc = JSON.parse(text()) as Doc;

    doc.formatVersion = 2;
    expect(appErrors('schema', JSON.stringify(doc))[0]?.code).toBe('newer_version');
  });
});
