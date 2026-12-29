// @vitest-environment node
// SSD-190: парсер. Оракул — решение владельца, перечисленное здесь руками, а не прочитанное из кода: id constructor, prototype
// и __proto__ зарезервированы (reserved_id), любое другое имя из Object.prototype и двойники регистра/Unicode — обычные id.
import { describe, expect, it } from 'vitest';
import {
  parseProjectFile,
  parseSchemaFile,
  serializeSchema,
} from '../../src/storage/serialization';
import { parseSchemaFile as modelParseSchema } from '../../src/model';
import { at, sub, type Doc } from './support';

// Пути держателей незнакомых полей: узел, связь, конец связи, layout, записи раскладки, излом.
const HOLDERS = [
  'nodes.0',
  'edges.0',
  'edges.0.from',
  'layout',
  'layout.nodes.n_a',
  'layout.edges.e_1',
  'layout.edges.e_1.waypoints.0',
];

const RESERVED = ['__proto__', 'constructor', 'prototype'] as const;
// Собственные имена Object.prototype в этой среде (список берётся из среды как инструмент; оракул поверх него написан руками).
const PROTO_KEYS = Object.getOwnPropertyNames(Object.prototype).filter(
  (k) => !(RESERVED as readonly string[]).includes(k),
);
const LOOKALIKES = [
  'Constructor',
  'CONSTRUCTOR',
  ' constructor',
  'constructor ',
  'constructor\u200b',
  'prototype ',
  'Prototype',
  '__proto__ ',
  '_proto_',
  '__proto',
  'proto',
  'constructors',
  'constructor\u0000',
  'сonstructor', // первая буква кириллическая
];

const schemaText = (o: {
  nodes?: string[];
  edges?: string[];
  layoutNodes?: Record<string, unknown>;
  layoutEdges?: Record<string, unknown>;
  extraNode?: Record<string, unknown>;
}): string => {
  const nodes = (o.nodes ?? ['n_a', 'n_b']).map((id) => ({
    id,
    type: 'service',
    name: id,
    ...(o.extraNode ?? {}),
  }));
  const first = nodes[0]?.id ?? 'n_a';
  const last = nodes[nodes.length - 1]?.id ?? 'n_b';
  const edges = (o.edges ?? ['e_1']).map((id) => ({
    id,
    type: 'http',
    from: { node: first },
    to: { node: last },
  }));

  return JSON.stringify({
    formatVersion: 1,
    id: 'sch_t',
    kind: 'architecture',
    name: 'T',
    nodes,
    edges,
    layout: { nodes: o.layoutNodes ?? {}, edges: o.layoutEdges ?? {} },
  });
};

// Собственный ключ (в том числе "__proto__") без обращения к сеттеру прототипа
const own = (key: string, value: unknown): Record<string, unknown> => {
  const o: Record<string, unknown> = {};

  Object.defineProperty(o, key, { value, enumerable: true, writable: true, configurable: true });

  return o;
};

describe('SSD-190: зарезервированные id отклоняются, остальные — обычные', () => {
  for (const id of RESERVED) {
    it(`id узла "${id}": reserved_id с этим id в сообщении, путь nodes[1].id`, () => {
      const r = parseSchemaFile(schemaText({ nodes: ['n_a', id], edges: ['e_1'] }));

      expect(r.ok).toBe(false);

      if (r.ok) {
        return;
      }

      const hit = r.errors.filter((e) => e.code === 'reserved_id');

      expect(hit.length).toBeGreaterThanOrEqual(1);
      expect(hit[0]!.path).toBe('nodes[1].id');
      expect(hit[0]!.message).toContain(`"${id}"`);
    });
    it(`id связи "${id}": reserved_id, путь edges[1].id`, () => {
      const r = parseSchemaFile(schemaText({ edges: ['e_0', id] }));

      expect(r.ok).toBe(false);

      if (r.ok) {
        return;
      }

      expect(r.errors.some((e) => e.code === 'reserved_id' && e.path === 'edges[1].id')).toBe(true);
    });
    it(`id схемы в проекте "${id}": reserved_id, путь schemas[1].id`, () => {
      const text = JSON.stringify({
        formatVersion: 1,
        id: 'prj_1',
        name: 'P',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        schemas: [
          {
            id: 'sch_ok',
            file: 'schemas/a.schema.json',
            name: 'A',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
          { id, file: 'schemas/b.schema.json', name: 'B', updatedAt: '2026-01-01T00:00:00.000Z' },
        ],
      });
      const r = parseProjectFile(text);

      expect(r.ok).toBe(false);

      if (r.ok) {
        return;
      }

      expect(r.errors.some((e) => e.code === 'reserved_id' && e.path === 'schemas[1].id')).toBe(
        true,
      );
    });
    it(`конец связи на отсутствующий узел "${id}": dangling_edge, а не исключение`, () => {
      const t = JSON.parse(schemaText({})) as { edges: { from: { node: string } }[] };

      t.edges[0]!.from.node = id;
      const r = parseSchemaFile(JSON.stringify(t));

      expect(r.ok).toBe(false);

      if (r.ok) {
        return;
      }

      expect(r.errors.map((e) => e.code)).toContain('dangling_edge');
    });
    it(`узел "${id}" дважды: сообщены и reserved_id, и duplicate_id`, () => {
      const r = parseSchemaFile(schemaText({ nodes: [id, id, 'n_z'], edges: [] }));

      expect(r.ok).toBe(false);

      if (r.ok) {
        return;
      }

      const codes = r.errors.map((e) => e.code);

      expect(codes).toContain('reserved_id');
      expect(codes).toContain('duplicate_id');
    });
    it(`id "${id}" у узла и у связи сразу: файл отклонён`, () => {
      const r = parseSchemaFile(schemaText({ nodes: ['n_a', id], edges: [id] }));

      expect(r.ok).toBe(false);
    });
  }

  it('контроль: обычный id тем же построителем принимается (отклоняет не построитель)', () => {
    const r = parseSchemaFile(schemaText({ nodes: ['n_a', 'n_z'], edges: ['e_1'] }));

    expect(r.ok).toBe(true);
  });

  for (const role of ['node', 'edge'] as const) {
    for (const id of [...PROTO_KEYS, ...LOOKALIKES]) {
      it(`${role === 'node' ? 'id узла' : 'id связи'} ${JSON.stringify(id)} — обычный id (с раскладкой), переживает чтение → запись → чтение`, () => {
        const text =
          role === 'node'
            ? schemaText({
                nodes: ['n_a', id],
                edges: ['e_1'],
                layoutNodes: own(id, { x: 7, y: 9 }),
              })
            : schemaText({ edges: [id], layoutEdges: own(id, { waypoints: [{ x: 1, y: 2 }] }) });
        const before = [
          Object.getOwnPropertyNames(Object.prototype).join(),
          Object.getOwnPropertyNames(Object.prototype.hasOwnProperty).join(),
        ];
        const r = parseSchemaFile(text);

        expect(r.ok).toBe(true);

        if (!r.ok) {
          return;
        }

        const map = role === 'node' ? r.data.layout.nodes : r.data.layout.edges;

        expect(Object.hasOwn(map, id)).toBe(true);
        expect(r.warnings).toEqual([]);
        const out = serializeSchema(r.data);
        const again = parseSchemaFile(out);

        expect(again.ok).toBe(true);

        if (!again.ok) {
          return;
        }

        expect(again.data).toEqual(r.data);
        expect(serializeSchema(again.data)).toBe(out);
        const obj = JSON.parse(out) as { layout: { nodes: object; edges: object } };

        expect(Object.hasOwn(role === 'node' ? obj.layout.nodes : obj.layout.edges, id)).toBe(true);
        expect([
          Object.getOwnPropertyNames(Object.prototype).join(),
          Object.getOwnPropertyNames(Object.prototype.hasOwnProperty).join(),
        ]).toEqual(before);
      });
    }
  }
});

describe('SSD-190: ключи раскладки без элемента', () => {
  for (const id of ['constructor', 'prototype', ...PROTO_KEYS]) {
    it(`ключ "${id}" в layout.nodes/edges без элемента: предупреждение orphan_layout, запись убрана, файл открывается`, () => {
      const text = schemaText({
        layoutNodes: own(id, { x: 1, y: 2 }),
        layoutEdges: own(id, { waypoints: [] }),
      });
      const r = parseSchemaFile(text);

      expect(r.ok).toBe(true);

      if (!r.ok) {
        return;
      }

      const paths = r.warnings.map((w) => `${w.code}:${w.path}`).sort();

      expect(paths).toEqual([
        `orphan_layout:layout.edges.${id}`,
        `orphan_layout:layout.nodes.${id}`,
      ]);
      expect(Object.hasOwn(r.data.layout.nodes, id)).toBe(false);
      expect(Object.hasOwn(r.data.layout.edges, id)).toBe(false);
      expect(Object.keys(r.data.layout.nodes)).toEqual([]);
      const out = serializeSchema(r.data);

      expect(JSON.parse(out).layout).toEqual({ nodes: {}, edges: {} });
    });
  }

  it('ключ раскладки "__proto__" без элемента сообщается (reserved_key), а не теряется молча', () => {
    const text = `{"formatVersion":1,"id":"s","kind":"architecture","name":"T","nodes":[],"edges":[],"layout":{"nodes":{"__proto__":{"x":1,"y":2}},"edges":{}}}`;
    const r = parseSchemaFile(text);

    expect(r.ok).toBe(false);

    if (r.ok) {
      return;
    }

    expect(r.errors.map((e) => e.code)).toContain('reserved_key');
  });
  it('запись раскладки настоящего узла "n_a" рядом с осиротевшей "constructor" сохраняется', () => {
    const r = parseSchemaFile(
      schemaText({
        layoutNodes: { ...own('constructor', { x: 1, y: 1 }), n_a: { x: 5, y: 6 } },
      }),
    );

    expect(r.ok).toBe(true);

    if (!r.ok) {
      return;
    }

    expect(r.data.layout.nodes).toEqual({ n_a: { x: 5, y: 6 } });
    expect(r.warnings.length).toBe(1);
  });
});

describe('SSD-190: незнакомые поля и ключи props с именами из Object.prototype переживают круг байт в байт', () => {
  const NAMES = ['constructor', 'prototype', ...PROTO_KEYS];

  it('имена незнакомых полей в узле, связи, конце связи, layout, записях раскладки и корне файла', () => {
    const doc = {
      formatVersion: 1,
      id: 'sch_t',
      kind: 'architecture',
      name: 'T',
      nodes: [
        { id: 'n_a', type: 'service', name: 'A' },
        { id: 'n_b', type: 'service', name: 'B' },
      ],
      edges: [{ id: 'e_1', type: 'http', from: { node: 'n_a' }, to: { node: 'n_b' } }],
      layout: {
        nodes: { n_a: { x: 1, y: 2 }, n_b: { x: 3, y: 4 } },
        edges: { e_1: { waypoints: [{ x: 1, y: 1 }] } },
      },
    } as Doc;

    NAMES.forEach((k, i) => {
      Object.defineProperty(doc, k, {
        value: `root-${i}`,
        enumerable: true,
        writable: true,
        configurable: true,
      });

      for (const holder of HOLDERS.map((h) => sub(doc, h))) {
        Object.defineProperty(holder, k, {
          value: { deep: [i, k] },
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
    });
    const text = JSON.stringify(doc);
    const r = parseSchemaFile(text);

    expect(r.ok).toBe(true);

    if (!r.ok) {
      return;
    }

    const out = serializeSchema(r.data);
    const parsedOut = JSON.parse(out) as Doc;

    for (const [i, k] of NAMES.entries()) {
      expect(Object.hasOwn(parsedOut, k)).toBe(true);
      expect(parsedOut[k]).toBe(`root-${i}`);

      for (const h of HOLDERS.map((p) => sub(parsedOut, p))) {
        expect(Object.hasOwn(h, k)).toBe(true);
        expect(h[k]).toEqual({ deep: [i, k] });
      }
    }

    // устойчиво: второй круг даёт те же байты
    const r2 = parseSchemaFile(out);

    expect(r2.ok).toBe(true);

    if (r2.ok) {
      expect(serializeSchema(r2.data)).toBe(out);
    }
  });

  it('ключи props constructor/prototype/toString сохраняются (узел и связь)', () => {
    const props = {
      ...own('constructor', 1),
      ...own('prototype', { a: 2 }),
      toString: 'x',
      hasOwnProperty: 3,
    };
    const text = JSON.stringify({
      formatVersion: 1,
      id: 'sch_t',
      kind: 'architecture',
      name: 'T',
      nodes: [
        { id: 'n_a', type: 'service', name: 'A', props },
        { id: 'n_b', type: 'service', name: 'B' },
      ],
      edges: [{ id: 'e_1', type: 'http', from: { node: 'n_a' }, to: { node: 'n_b' }, props }],
      layout: { nodes: {}, edges: {} },
    });
    const r = parseSchemaFile(text);

    expect(r.ok).toBe(true);

    if (!r.ok) {
      return;
    }

    const out = JSON.parse(serializeSchema(r.data)) as Doc;

    expect(at(out, 'nodes.0.props')).toEqual(props);
    expect(Object.hasOwn(sub(out, 'nodes.0.props'), 'constructor')).toBe(true);
    expect(at(out, 'edges.0.props')).toEqual(props);
  });

  it('reserved_key: "__proto__" как имя незнакомого поля по-прежнему отклоняется явно (решение SSD-188 не менялось)', () => {
    const r = modelParseSchema(
      JSON.parse(
        `{"formatVersion":1,"id":"s","kind":"architecture","name":"T","nodes":[{"id":"n","type":"service","name":"N","__proto__":{"x":1}}],"edges":[],"layout":{"nodes":{},"edges":{}}}`,
      ),
    );

    expect(r.ok).toBe(false);
  });
});
