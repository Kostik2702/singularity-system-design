import { enablePatches, produce, produceWithPatches } from 'immer';
import { describe, expect, it } from 'vitest';
import { abcSchema } from '../fixtures';
import type { SchemaFile } from '../schema/format';
import { syncContractCounts } from './counts';
import { emptyContractsFile, type ContractsFile } from './file';

enablePatches();

const docOf = (edges: Record<string, unknown[]>): ContractsFile => ({
  ...emptyContractsFile('sch_1'),
  edges,
});
const counts = (s: SchemaFile) => s.edges.map((e) => e.contractCount);

describe('syncContractCounts', () => {
  it('puts the length of the list of every edge into the index; no list, no key', () => {
    const schema = abcSchema();
    schema.edges[0]!.contractCount = 9;
    schema.edges[2]!.contractCount = 4;
    const next = produce(schema, (d) =>
      syncContractCounts(d, docOf({ e1: [{}, {}, {}], e2: [{}] })),
    );
    expect(counts(next)).toEqual([3, 1, undefined]);
    expect('contractCount' in next.edges[2]!).toBe(false);
  });

  it('a value that is not a valid index is replaced or dropped', () => {
    const schema = abcSchema();
    (schema.edges[0] as { contractCount: unknown }).contractCount = 'many';
    (schema.edges[1] as { contractCount: unknown }).contractCount = 0;
    const next = produce(schema, (d) => syncContractCounts(d, docOf({ e1: [{}] })));
    expect(counts(next)).toEqual([1, undefined, undefined]);
  });

  it('only the listed edges when `edgeIds` is given; unknown ids are ignored', () => {
    const schema = abcSchema();
    const doc = docOf({ e1: [{}], e2: [{}, {}] });
    const next = produce(schema, (d) => syncContractCounts(d, doc, ['e2', 'ghost']));
    expect(counts(next)).toEqual([undefined, 2, undefined]);
    const none = produce(schema, (d) => syncContractCounts(d, doc, []));
    expect(none).toBe(schema);
  });

  it('a consistent pair makes no patch and keeps the reference', () => {
    const schema = abcSchema();
    schema.edges[0]!.contractCount = 2;
    const [next, patches] = produceWithPatches(schema, (d) =>
      syncContractCounts(d, docOf({ e1: [{}, {}] })),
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
});
