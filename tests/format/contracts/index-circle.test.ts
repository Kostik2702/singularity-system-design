// @vitest-environment node
// SSD-466 CT-T1, criterion 2 (NFR-11, C-18): a schema file with the contract index written by the 0.1.0 serializer
// (commit 13c748f, which keeps `contractCount` as an unknown edge key, after the known ones) is read and written
// by the current serializer byte for byte. The fixtures were produced by the 13c748f code itself, not by hand.
import { describe, expect, it } from 'vitest';
import { contractCount } from '@/model/contracts';
import { EDGE_KEYS } from '@/model/schema/format';
import { parseSchemaFile, serializeSchema } from '@/storage/serialization';
import { FIX, ajvSchema, readText } from './support';

const GOLDEN = ['chat-full-index.0.1.0.schema.json', 'unicode-and-values-index.0.1.0.schema.json'];

describe('NFR-11 circle: index written by 0.1.0, read and written by the new version', () => {
  it('contractCount is the last of EDGE_KEYS (a precondition of the byte equality)', () => {
    expect(EDGE_KEYS[EDGE_KEYS.length - 1]).toBe('contractCount');
    expect(EDGE_KEYS.indexOf('contractCount')).toBe(EDGE_KEYS.length - 1);
  });

  it.each(GOLDEN)(
    '%s: the golden file really has the index after every other edge key (control of the fixture)',
    (name) => {
      const raw = JSON.parse(readText(FIX, name)) as { edges: Record<string, unknown>[] };

      expect(raw.edges.length).toBeGreaterThan(0);

      for (const edge of raw.edges) {
        const keys = Object.keys(edge);

        expect(keys[keys.length - 1]).toBe('contractCount');
      }
    },
  );

  it.each(GOLDEN)('%s: parse then serialize gives the same bytes', (name) => {
    const text = readText(FIX, name);
    const result = parseSchemaFile(text);

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    expect(result.warnings).toEqual([]);
    expect(serializeSchema(result.data)).toBe(text);
  });

  it.each(GOLDEN)(
    '%s: the index values survive as numbers and are read by contractCount()',
    (name) => {
      const text = readText(FIX, name);
      const raw = JSON.parse(text) as { edges: { id: string; contractCount: number }[] };
      const result = parseSchemaFile(text);

      expect(result.ok).toBe(true);

      if (!result.ok) {
        return;
      }

      expect(result.data.edges.map((edge) => contractCount(edge))).toEqual(
        raw.edges.map((edge) => edge.contractCount),
      );
      expect(result.data.edges.map((edge) => edge.contractCount)).toEqual(
        raw.edges.map((edge) => edge.contractCount),
      );
    },
  );

  it.each(GOLDEN)('%s: the written file passes Ajv over schema/schema.schema.json', (name) => {
    const schema = ajvSchema(JSON.parse(readText(FIX, name)));

    expect(schema.messages).toEqual([]);
  });

  it('a stale or invalid index on disk is dropped on write: the next write is the file without the key (C-18)', () => {
    const raw = JSON.parse(readText(FIX, GOLDEN[0]!)) as { edges: Record<string, unknown>[] };

    raw.edges[0]!.contractCount = 0;
    raw.edges[1]!.contractCount = '3';
    const result = parseSchemaFile(JSON.stringify(raw));

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    const out = JSON.parse(serializeSchema(result.data)) as { edges: Record<string, unknown>[] };

    expect('contractCount' in out.edges[0]!).toBe(false);
    expect('contractCount' in out.edges[1]!).toBe(false);
    expect(out.edges[2]!.contractCount).toBe(3);
  });

  it('a second round trip is a fixed point (write(read(write(read(x)))) = write(read(x)))', () => {
    const text = readText(FIX, GOLDEN[0]!);
    const once = serializeSchema((parseSchemaFile(text) as unknown as { data: never }).data);
    const twice = serializeSchema((parseSchemaFile(once) as unknown as { data: never }).data);

    expect(twice).toBe(once);
  });
});
