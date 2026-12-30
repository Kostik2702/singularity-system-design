// @vitest-environment node
// Edge waypoints and unknown fields of an edge layout entry survive read and write byte for byte. The reference is
// written by hand: waypoints first, then unknown keys in UTF-16 code unit order.
import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import { addEdge, addNode, setEdgeWaypoints } from '@/model/ops';
import { parseSchemaFile, serializeSchema } from '@/storage/serialization';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { seededRandom } from '@/model/fixtures-random';
import {
  appErrors,
  at,
  mustParseSchema,
  readFixture,
  reverseKeys,
  shuffleKeys,
  subtreeOf,
} from './support';

const NAME = 'edge-waypoints.schema.json';

function text() {
  return readFixture('good', NAME);
}

function model() {
  return mustParseSchema(text());
}

function edgeRecord(out: unknown, id: string): RawRecord {
  return subtreeOf(out, `layout.edges.${id}`);
}

describe('a file with bends and unknown layout.edges fields', () => {
  it('a read → write round trip gives the same bytes, formatVersion stays 1', () => {
    const out = serializeSchema(model());

    expect(out).toBe(text());
    expect(out.startsWith('{\n  "formatVersion": 1,\n')).toBe(true);
  });

  it('a second round trip gives the same bytes too', () => {
    const once = serializeSchema(model());

    expect(serializeSchema(mustParseSchema(once))).toBe(text());
  });

  it('in an edge entry: waypoints first, unknown keys by code units (U+D83D before U+FF5E)', () => {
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
    // The order by code points would differ: U+FF5E comes before U+1F600
    expect('～'.codePointAt(0)!).toBeLessThan('😀'.codePointAt(0)!);
  });

  it('bends and their order, fractional and small numbers, unknown fields of bend and entry are in the parsed model', () => {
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

  it('an entry without bends stays a `{ waypoints: [] }` entry', () => {
    const out: unknown = JSON.parse(serializeSchema(model()));

    expect(edgeRecord(out, 'e_3')).toEqual({ waypoints: [] });
    expect(Object.keys(edgeRecord(out, 'e_3'))).toEqual(['waypoints']);
  });
});

describe('any key order on input gives the same bytes', () => {
  it('reversed key order at every level', () => {
    const reversed = JSON.stringify(reverseKeys(JSON.parse(text())), null, 2);

    expect(reversed).not.toBe(text());
    expect(serializeSchema(mustParseSchema(reversed))).toBe(text());
  });

  it('50 random orders (the seed is fixed), including inside an edge entry and a bend', () => {
    const value: unknown = JSON.parse(text());
    const nextRandom = seededRandom(175);
    const seen = new Set<string>();

    for (let i = 0; i < 50; i += 1) {
      const variant = JSON.stringify(shuffleKeys(value, nextRandom));

      seen.add(variant);
      expect(serializeSchema(mustParseSchema(variant))).toBe(text());
    }

    expect(seen.size).toBeGreaterThan(40);
  });

  it('a hand-shuffled entry: unknown keys before waypoints, not in ascending order', () => {
    const doc = JSON.parse(text()) as { layout: { edges: Record<string, RawRecord> } };
    const e1 = doc.layout.edges.e_1!;

    doc.layout.edges.e_1 = { '～': e1['～'], 'x-style': e1['x-style'], waypoints: e1.waypoints };
    const out: unknown = JSON.parse(serializeSchema(mustParseSchema(JSON.stringify(doc))));

    expect(Object.keys(edgeRecord(out, 'e_1'))).toEqual(['waypoints', 'x-style', '～']);
  });
});

describe("editing bends through a model operation leaves the entry's unknown fields alone", () => {
  const after = (edgeId: string, points: { x: number; y: number }[]) =>
    produce(model(), (draft) => setEdgeWaypoints(draft, edgeId, points));

  it("new bends replace the old ones, the entry's unknown fields and key order are the same; the round trip is stable", () => {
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
    expect(edgeRecord(parsed, 'e_4')).toEqual(edgeRecord(JSON.parse(text()), 'e_4'));
  });

  it('an empty bend list leaves an entry with `waypoints: []` and the unknown fields', () => {
    const out: unknown = JSON.parse(serializeSchema(after('e_4', [])));

    expect(edgeRecord(out, 'e_4')).toEqual({
      waypoints: [],
      'x-routing': { mode: 'orthogonal' },
    });
  });

  it('going back to the earlier bends gives the original bytes', () => {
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

  it('an edge added by an operation is written as `{ waypoints: [] }`, as before', () => {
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

describe('negatives: lost or damaged bends show up in the bytes and in parsing', () => {
  it('a removed unknown field of an entry changes the bytes (the round trip does not forgive the loss)', () => {
    const doc = JSON.parse(text()) as { layout: { edges: Record<string, RawRecord> } };

    delete doc.layout.edges.e_1!['x-style'];
    expect(serializeSchema(mustParseSchema(JSON.stringify(doc)))).not.toBe(text());
  });

  it('a different bend order gives different bytes: the order of points is part of the data', () => {
    const doc = JSON.parse(text()) as {
      layout: { edges: Record<string, { waypoints: unknown[] }> };
    };

    doc.layout.edges.e_1!.waypoints.reverse();
    expect(serializeSchema(mustParseSchema(JSON.stringify(doc)))).not.toBe(text());
  });

  it('a bend with a non-numeric coordinate is rejected by parsing, which names the path', () => {
    const doc = JSON.parse(text()) as {
      layout: { edges: Record<string, { waypoints: Record<string, unknown>[] }> };
    };

    doc.layout.edges.e_1!.waypoints[0]!.x = '200';
    const errors = appErrors('schema', JSON.stringify(doc));

    expect(errors[0]?.code).toBe('invalid_shape');
    expect(errors[0]?.path).toBe('layout.edges.e_1.waypoints[0].x');
  });

  it('waypoints that are not an array are rejected by parsing', () => {
    const doc = JSON.parse(text()) as { layout: { edges: Record<string, RawRecord> } };

    doc.layout.edges.e_2!.waypoints = {};
    const result = parseSchemaFile(JSON.stringify(doc));

    expect(result.ok).toBe(false);
  });

  it('an entry without waypoints is rejected, unknown fields do not stand in for them', () => {
    const doc = JSON.parse(text()) as { layout: { edges: Record<string, RawRecord> } };

    delete doc.layout.edges.e_2!.waypoints;
    const errors = appErrors('schema', JSON.stringify(doc));

    expect(errors[0]?.path).toBe('layout.edges.e_2.waypoints');
  });

  it('formatVersion 2 with the same bends is rejected as newer', () => {
    const doc = JSON.parse(text()) as RawRecord;

    doc.formatVersion = 2;
    expect(appErrors('schema', JSON.stringify(doc))[0]?.code).toBe('newer_version');
  });
});
