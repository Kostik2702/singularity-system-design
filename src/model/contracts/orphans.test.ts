import { describe, expect, it } from 'vitest';
import { emptyContractsFile, type ContractsFile } from './file';
import { dropOrphans } from './orphans';

const doc: ContractsFile = {
  ...emptyContractsFile('sch_1'),
  edges: { a: [{ id: 'c1' }], b: [{ id: 'c2' }], z: [{ id: 'c3' }] },
  extra: { kept: true },
};

describe('dropOrphans', () => {
  it('removes the records of edges that are not known and keeps the order of the others', () => {
    const next = dropOrphans(doc, new Set(['a', 'z']));
    expect(Object.keys(next.edges)).toEqual(['a', 'z']);
    expect(next.edges['a']).toBe(doc.edges['a']);
    expect(next).not.toBe(doc);
    expect(doc.edges['b']).toBeDefined();
  });

  it('keeps the other keys of the document, their order included', () => {
    const next = dropOrphans(doc, new Set(['a']));
    expect(Object.keys(next)).toEqual(['formatVersion', 'schemaId', 'edges', 'extra']);
    expect(next['extra']).toBe(doc['extra']);
  });

  it('the same reference when there is nothing to drop', () => {
    expect(dropOrphans(doc, new Set(['a', 'b', 'z', 'more']))).toBe(doc);
    const empty = emptyContractsFile('sch_1');
    expect(dropOrphans(empty, new Set())).toBe(empty);
  });

  it('an empty set of known edges drops every record', () => {
    expect(dropOrphans(doc, new Set()).edges).toEqual({});
  });
});
