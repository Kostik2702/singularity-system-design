// @vitest-environment node
// SSD-175 + SSD-190: ключи и id из Object.prototype в layout.edges и вокруг; оракул — текст, написанный руками.
// Зарезервированы только __proto__, constructor и prototype как id (reserved_id); остальные имена Object.prototype — обычные id,
// а как имена незнакомых полей записи раскладки связи constructor и прочие проходят круг байт в байт.
import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import { setEdgeWaypoints } from '@/model/ops';
import { parseSchemaFile, serializeSchema } from '@/storage/serialization';

const HAND = `{
  "formatVersion": 1,
  "id": "sch_proto1",
  "kind": "architecture",
  "name": "proto keys",
  "nodes": [
    {
      "id": "isPrototypeOf",
      "type": "client",
      "name": "A"
    },
    {
      "id": "propertyIsEnumerable",
      "type": "service",
      "name": "B"
    }
  ],
  "edges": [
    {
      "id": "toString",
      "type": "http",
      "from": {
        "node": "isPrototypeOf"
      },
      "to": {
        "node": "propertyIsEnumerable"
      }
    },
    {
      "id": "valueOf",
      "type": "http",
      "from": {
        "node": "propertyIsEnumerable"
      },
      "to": {
        "node": "isPrototypeOf"
      }
    },
    {
      "id": "hasOwnProperty",
      "type": "http",
      "from": {
        "node": "propertyIsEnumerable"
      },
      "to": {
        "node": "propertyIsEnumerable"
      }
    }
  ],
  "layout": {
    "nodes": {
      "isPrototypeOf": {
        "x": 0,
        "y": 0
      },
      "propertyIsEnumerable": {
        "x": 5,
        "y": 5
      }
    },
    "edges": {
      "toString": {
        "waypoints": [
          {
            "x": 1,
            "y": 2,
            "constructor": 1,
            "toString": {
              "a": 1
            }
          }
        ],
        "__defineGetter__": 1,
        "constructor": "c",
        "hasOwnProperty": [
          1,
          2
        ],
        "toString": null,
        "valueOf": {
          "constructor": {
            "toString": 0
          }
        }
      },
      "valueOf": {
        "waypoints": [],
        "constructor": "kept"
      },
      "hasOwnProperty": {
        "waypoints": []
      }
    }
  }
}
`;

function parse() {
  const result = parseSchemaFile(HAND);

  if (!result.ok) {
    throw new Error(JSON.stringify(result.errors));
  }

  return result.data;
}

describe('SSD-175: ключи из Object.prototype', () => {
  it('круг байт в байт: id связи/узла toString/valueOf/hasOwnProperty, незнакомые поля с именами constructor, hasOwnProperty, toString, valueOf', () => {
    expect(serializeSchema(parse())).toBe(HAND);
  });

  it('модель держит незнакомые поля как собственные свойства', () => {
    const parsed = parse();
    const record = parsed.layout.edges['toString'] as Record<string, unknown>;

    for (const key of [
      'constructor',
      'hasOwnProperty',
      'toString',
      'valueOf',
      '__defineGetter__',
    ]) {
      expect(Object.hasOwn(record, key)).toBe(true);
    }

    expect(Object.hasOwn(parsed.layout.edges, 'hasOwnProperty')).toBe(true);
  });

  it('setEdgeWaypoints на связи toString с записью: незнакомые поля те же, изломы заменены', () => {
    const next = produce(parse(), (draft) => setEdgeWaypoints(draft, 'toString', [{ x: 9, y: 9 }]));
    const out = serializeSchema(next);

    expect(out).toBe(
      HAND.replace('"x": 1,\n            "y": 2,', '"x": 9,\n            "y": 9,').replace(
        /,\n {12}"constructor": 1,\n {12}"toString": \{\n {14}"a": 1\n {12}\}/,
        '',
      ),
    );
  });

  it('setEdgeWaypoints на связи без записи (id hasOwnProperty): создаёт собственную запись, прототип чист', () => {
    const base = parse();
    // убираем запись у связи 'hasOwnProperty' из layout
    const noEntry = produce(base, (draft) => {
      delete draft.layout.edges['hasOwnProperty'];
    });

    expect(Object.hasOwn(noEntry.layout.edges, 'hasOwnProperty')).toBe(false);
    const empty = produce(noEntry, (draft) => setEdgeWaypoints(draft, 'hasOwnProperty', []));

    expect(Object.hasOwn(empty.layout.edges, 'hasOwnProperty')).toBe(false);
    const made = produce(noEntry, (draft) =>
      setEdgeWaypoints(draft, 'hasOwnProperty', [{ x: 3, y: 4 }]),
    );

    expect(Object.hasOwn(made.layout.edges, 'hasOwnProperty')).toBe(true);
    expect(made.layout.edges['hasOwnProperty']).toEqual({ waypoints: [{ x: 3, y: 4 }] });
    const out = JSON.parse(serializeSchema(made));

    expect(out.layout.edges.hasOwnProperty).toEqual({ waypoints: [{ x: 3, y: 4 }] });
    expect(({} as Record<string, unknown>)['waypoints']).toBeUndefined();
    // второй круг
    expect(serializeSchema(parseOk(serializeSchema(made)))).toBe(serializeSchema(made));
  });

  it('запись у edge toString при пустом списке остаётся с незнакомыми полями', () => {
    const out = JSON.parse(
      serializeSchema(produce(parse(), (draft) => setEdgeWaypoints(draft, 'toString', []))),
    );

    expect(out.layout.edges.toString.waypoints).toEqual([]);
    expect(out.layout.edges.toString.constructor).toBe('c');
  });

  it('контроль: __proto__ как незнакомый ключ записи отклоняется (решение формата), а не теряется молча', () => {
    const doc = JSON.parse(HAND);
    const text = JSON.stringify(doc).replace('"__defineGetter__":1', '"__proto__":1');

    expect(text).toContain('"__proto__"');
    const result = parseSchemaFile(text);

    expect(result.ok).toBe(false);
  });

  it('SSD-190: id связи constructor и prototype отклоняются (reserved_id), а те же имена как незнакомые поля записи проходят', () => {
    for (const id of ['constructor', 'prototype']) {
      const bad = HAND.replace('"id": "hasOwnProperty"', `"id": ${JSON.stringify(id)}`);

      expect(bad).not.toBe(HAND);
      const result = parseSchemaFile(bad);

      expect(result.ok).toBe(false);

      if (result.ok) {
        continue;
      }

      expect(
        result.errors.some((error) => error.code === 'reserved_id' && error.path === 'edges[2].id'),
      ).toBe(true);
    }

    expect(parseSchemaFile(HAND).ok).toBe(true);
  });
});

function parseOk(text: string) {
  const result = parseSchemaFile(text);

  if (!result.ok) {
    throw new Error(JSON.stringify(result.errors));
  }

  return result.data;
}

describe('SSD-175: числа и юникод в изломах и незнакомых полях', () => {
  const doc = (waypoints: unknown, extra: Record<string, unknown> = {}) => `{
  "formatVersion": 1,
  "id": "sch_num1",
  "kind": "architecture",
  "name": "n",
  "nodes": [
    {
      "id": "a",
      "type": "client",
      "name": "A"
    }
  ],
  "edges": [
    {
      "id": "e",
      "type": "http",
      "from": {
        "node": "a"
      },
      "to": {
        "node": "a"
      }
    }
  ],
  "layout": {
    "nodes": {
      "a": {
        "x": 0,
        "y": 0
      }
    },
    "edges": {
      "e": ${JSON.stringify({ waypoints, ...extra }, null, 2).replace(/\n/g, '\n      ')}
    }
  }
}
`;

  it('крайние числа: 1e21, 5e-324, большие целые, отрицательные, 0.1 — круг байт в байт', () => {
    const text = doc([
      { x: 1e21, y: 5e-324 },
      { x: -1e21, y: 123456789012345680000 },
      { x: 0.1, y: -0.000001 },
      { x: 9007199254740991, y: -9007199254740991 },
    ]);

    expect(serializeSchema(parseOk(text))).toBe(text);
  });

  it('юникод в ключах и значениях незнакомых полей: одиночный суррогат, управляющие, U+2028, эмодзи', () => {
    // порядок вставки = ожидаемый порядок по кодовым единицам
    const extra: Record<string, unknown> = {};

    for (const key of [
      '\u0001',
      'a"b\\c',
      'e\u0301',
      '\u00e9',
      '\u2028',
      '\ud800',
      '\ud83d\ude00',
      '\uff5e',
    ]) {
      extra[key] = 'v';
    }

    expect(Object.keys(extra)).toHaveLength(8);
    const text = doc([{ x: 1, y: 2 }], extra);

    expect(serializeSchema(parseOk(text))).toBe(text);
  });
});
