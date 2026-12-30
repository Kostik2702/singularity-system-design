import { enablePatches, produce, produceWithPatches } from 'immer';
import { describe, expect, it, vi } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { abcSchema } from '@/model/fixtures';
import { syncContractCounts } from './counts';
import { emptyContractsFile } from './file';

enablePatches();

function docOf(edges: Record<string, unknown[]>): ContractsFile {
  return {
    ...emptyContractsFile('sch_1'),
    edges,
  };
}

function counts(schema: SchemaFile) {
  return schema.edges.map((edge) => edge.contractCount);
}

describe('syncContractCounts', () => {
  it('puts the length of the list of every edge into the index; no list, no key', () => {
    const schema = abcSchema();

    schema.edges[0]!.contractCount = 9;
    schema.edges[2]!.contractCount = 4;
    const next = produce(schema, (draft) =>
      syncContractCounts(draft, docOf({ e1: [{}, {}, {}], e2: [{}] })),
    );

    expect(counts(next)).toEqual([3, 1, undefined]);
    expect('contractCount' in next.edges[2]!).toBe(false);
  });

  it('a value that is not a valid index is replaced or dropped', () => {
    const schema = abcSchema();

    (schema.edges[0] as { contractCount: unknown }).contractCount = 'many';
    (schema.edges[1] as { contractCount: unknown }).contractCount = 0;
    const next = produce(schema, (draft) => syncContractCounts(draft, docOf({ e1: [{}] })));

    expect(counts(next)).toEqual([1, undefined, undefined]);
  });

  it('only the listed edges when `edgeIds` is given; unknown ids are ignored', () => {
    const schema = abcSchema();
    const doc = docOf({ e1: [{}], e2: [{}, {}] });
    const next = produce(schema, (draft) => syncContractCounts(draft, doc, ['e2', 'ghost']));

    expect(counts(next)).toEqual([undefined, 2, undefined]);
    const none = produce(schema, (draft) => syncContractCounts(draft, doc, []));

    expect(none).toBe(schema);
  });

  it('a consistent pair makes no patch and keeps the reference', () => {
    const schema = abcSchema();

    schema.edges[0]!.contractCount = 2;
    const [next, patches] = produceWithPatches(schema, (draft) =>
      syncContractCounts(draft, docOf({ e1: [{}, {}] })),
    );

    expect(patches).toEqual([]);
    expect(next).toBe(schema);
  });

  it('works on a plain object and reads the document of the contracts only', () => {
    const schema = abcSchema();
    const doc = docOf({ e3: [{}] });
    const before = structuredClone(doc);

    syncContractCounts(schema, doc);
    expect(counts(schema)).toEqual([undefined, undefined, 1]);
    expect(doc).toEqual(before);
  });

  describe('the recipe changed the list of edges before the call', () => {
    const idsOf = (schema: SchemaFile) => schema.edges.map((edge) => edge.id);
    const doc = docOf({ e1: [{}], e2: [{}, {}], e3: [{}, {}, {}] });

    it('a deleted edge: no crash, the count lands on the right edge', () => {
      const next = produce(abcSchema(), (draft) => {
        draft.edges.splice(0, 1);
        syncContractCounts(draft, doc, ['e3']);
      });

      expect(idsOf(next)).toEqual(['e2', 'e3']);
      expect(counts(next)).toEqual([undefined, 3]);
    });

    it('an inserted edge: the count lands on the right edge', () => {
      const next = produce(abcSchema(), (draft) => {
        draft.edges.unshift({ id: 'e0', type: 'http', from: { node: 'a' }, to: { node: 'b' } });
        syncContractCounts(draft, doc, ['e3']);
      });

      expect(idsOf(next)).toEqual(['e0', 'e1', 'e2', 'e3']);
      expect(counts(next)).toEqual([undefined, undefined, undefined, 3]);
    });

    it('a reordered list: the count lands on the right edge', () => {
      const next = produce(abcSchema(), (draft) => {
        draft.edges.reverse();
        syncContractCounts(draft, doc, ['e1']);
      });

      expect(idsOf(next)).toEqual(['e3', 'e2', 'e1']);
      expect(counts(next)).toEqual([undefined, undefined, 1]);
    });
  });

  describe('the listed edges only (NFR-06)', () => {
    const EDGES = 500;

    function bigEdge(i: number) {
      const edge = { id: `e_${i}`, type: 'http', from: { node: 'a' }, to: { node: 'b' } };

      if (i % 3 === 0) {
        return edge;
      }

      return { ...edge, contractCount: (i % 4) + 1 };
    }

    const big = (): { schema: SchemaFile; doc: ContractsFile } => {
      const schema = abcSchema();

      schema.edges = Array.from({ length: EDGES }, (_, i) => bigEdge(i)) as SchemaFile['edges'];
      const edges: Record<string, unknown[]> = {};

      for (const edge of schema.edges) {
        if (edge.contractCount !== undefined) {
          edges[edge.id] = Array.from({ length: edge.contractCount }, () => ({}));
        }
      }

      return { schema, doc: docOf(edges) };
    };

    it('after one edited contract the result equals the full recount, byte for byte', () => {
      for (const [id, list] of [
        ['e_7', [{}, {}, {}, {}, {}]],
        ['e_9', []],
        ['e_12', [{}]],
        ['e_0', [{}, {}]],
      ] as const) {
        const { schema, doc } = big();
        const edited = { ...doc, edges: { ...doc.edges, [id]: [...list] } };

        if (list.length === 0) {
          delete edited.edges[id];
        }

        const partial = produce(schema, (draft) => syncContractCounts(draft, edited, [id]));
        const full = produce(schema, (draft) => syncContractCounts(draft, edited));

        expect(JSON.stringify(partial)).toBe(JSON.stringify(full));
        expect(
          partial.edges.filter((edge, i) => edge !== schema.edges[i]).length,
        ).toBeLessThanOrEqual(1);
      }
    });

    it('the last edge is not skipped when it is the listed one', () => {
      const { schema, doc } = big();
      const last = `e_${EDGES - 1}`;
      const edited = { ...doc, edges: { ...doc.edges, [last]: [{}, {}, {}, {}, {}] } };
      const partial = produce(schema, (draft) => syncContractCounts(draft, edited, [last]));
      const full = produce(schema, (draft) => syncContractCounts(draft, edited));

      expect(partial.edges[EDGES - 1]!.contractCount).toBe(5);
      expect(JSON.stringify(partial)).toBe(JSON.stringify(full));
    });

    it('does not open a draft for the edges that are not listed', () => {
      const { schema, doc } = big();
      const edited = { ...doc, edges: { ...doc.edges, e_7: [{}, {}, {}, {}, {}, {}, {}] } };
      const proxies = vi.spyOn(Proxy, 'revocable');
      const next = produce(schema, (draft) => syncContractCounts(draft, edited, ['e_7']));
      const opened = proxies.mock.calls.length;

      proxies.mockRestore();
      expect(next.edges[7]!.contractCount).toBe(7);
      expect(opened).toBeLessThanOrEqual(4);
      const proxiesAll = vi.spyOn(Proxy, 'revocable');

      produce(schema, (draft) => syncContractCounts(draft, edited));
      expect(proxiesAll.mock.calls.length).toBeGreaterThan(EDGES);
      proxiesAll.mockRestore();
    });

    it('on a plain object the listed edges are found the same way', () => {
      const { schema, doc } = big();
      const edited = { ...doc, edges: { ...doc.edges, e_8: [{}, {}] } };

      syncContractCounts(schema, edited, ['e_8', 'ghost']);
      expect(schema.edges[8]!.contractCount).toBe(2);
      expect(schema.edges[7]!.contractCount).toBe((7 % 4) + 1);
    });
  });
});
