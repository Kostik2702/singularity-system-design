// SSD-497 (tester), moved by SSD-470: FR-95 — contractCount on an edge is the last edge key and adds exactly one
// line to the schema text; serializeContracts order by a hand-written expected text (А-10, CONTRACTS_FILE_KEYS,
// unknown keys after known). The differential against the pre-CT-06 serializer was a one-off check of SSD-497 (it
// imported a private copy) and is not carried over; the remaining oracle is the hand-written key order below.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { EDGE_KEYS } from '@/model';
import {
  parseContractsFile,
  parseSchemaFile,
  serializeContracts,
  serializeSchema,
} from '@/storage/serialization';

async function jsonFiles(dir: string): Promise<string[]> {
  const out: string[] = [];

  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      out.push(...(await jsonFiles(full)));
    } else if (entry.name.endsWith('.json')) {
      out.push(full);
    }
  }

  return out;
}

describe('K1.2 serializeSchema with contractCount (FR-95)', () => {
  it('contractCount is the last edge key; without it the text is the same minus that one line', async () => {
    const files = await jsonFiles(path.resolve(__dirname, '../../fixtures'));
    let done = 0;

    for (const file of files) {
      const raw = JSON.parse(await fs.readFile(file, 'utf8'));

      if (
        !Array.isArray(raw?.edges) ||
        raw.edges.length === 0 ||
        raw.edges[0].contractCount !== undefined ||
        !parseSchemaFile(JSON.stringify(raw)).ok
      ) {
        continue;
      }

      const plain = parseSchemaFile(JSON.stringify(raw));

      raw.edges[0].contractCount = 2;
      const counted = parseSchemaFile(JSON.stringify(raw));

      if (!plain.ok || !counted.ok) {
        throw new Error(file);
      }

      const out = serializeSchema(counted.data);
      const from = out.indexOf(JSON.stringify(raw.edges[0].id));
      const edge = out.slice(from, out.indexOf('\n    }', from));
      const keys = [...edge.matchAll(/\n {6}"([^"]+)":/g)].map((match) => match[1]);
      const known = keys.filter((key) => (EDGE_KEYS as readonly string[]).includes(key as string));

      expect(known.at(-1), file).toBe('contractCount');
      // hand oracle: dropping the one line (and, when it closes the edge, the comma it added before itself)
      // gives the plain text; unknown edge keys stay after it (А-10)
      const lines = out.split('\n');
      const at = lines.findIndex((line) => /^ {6}"contractCount": 2,?$/.test(line));

      expect(at, file).toBeGreaterThan(0);
      const closes = !lines[at]!.endsWith(',');

      lines.splice(at, 1);

      if (closes) {
        lines[at - 1] = lines[at - 1]!.replace(/,$/, '');
      }

      expect(lines.join('\n'), file).toBe(serializeSchema(plain.data));
      done += 1;
    }

    // control: the sample had schemas with edges at all (a zero here would prove nothing)
    expect(done).toBeGreaterThan(3);
  });
});

describe('K2 serializeContracts', () => {
  const expected = `{
  "formatVersion": 1,
  "schemaId": "s",
  "edges": {
    "10": [],
    "9": [],
    "Z": [],
    "a": [],
    "e_b": [],
    "é": []
  },
  "alpha": {
    "a": 2,
    "b": 1
  },
  "zeta": 1
}
`;

  it('K2.2/K2.3 edges by code units (integer-like keys are not first-by-number), unknown top keys after known', () => {
    const doc = {
      zeta: 1,
      edges: { e_b: [], '10': [], é: [], '9': [], Z: [], a: [] },
      alpha: { b: 1, a: 2 },
      schemaId: 's',
      formatVersion: 1,
    };

    expect(serializeContracts(doc as never)).toBe(expected);
  });
  it('K2.1 deterministic and independent of insertion order', () => {
    const items = {
      formatVersion: 1,
      schemaId: 's',
      edges: { a: [], Z: [], '9': [], é: [], e_b: [], '10': [] },
      alpha: { a: 2, b: 1 },
      zeta: 1,
    };

    expect(serializeContracts(items as never)).toBe(expected);
    expect(serializeContracts(items as never)).toBe(serializeContracts(items as never));
  });
  it('K2.3b unknown key inside a contract goes after the known ones; K2.4 parse(serialize) round trip', () => {
    const doc = {
      formatVersion: 1 as const,
      schemaId: 's',
      edges: { e_1: [{ zzz: 1, method: 'GET', form: 'http', id: 'c_1', path: '/a' }] },
    };
    const text = serializeContracts(doc as never);

    expect(text.indexOf('"id"')).toBeLessThan(text.indexOf('"form"'));
    expect(text.indexOf('"method"')).toBeLessThan(text.indexOf('"zzz"'));
    const back = parseContractsFile(text);

    if (!back.ok) {
      throw new Error(JSON.stringify(back));
    }

    expect(back.data).toEqual(doc);
    expect(serializeContracts(back.data)).toBe(text);
  });
});
