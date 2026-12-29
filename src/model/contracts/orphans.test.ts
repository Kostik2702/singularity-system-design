import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import { emptyContractsFile } from './file';
import { dropOrphans, holdsOrphans } from './orphans';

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

describe('holdsOrphans', () => {
  it('true when an edge that is not known has contracts', () => {
    expect(holdsOrphans(doc, new Set(['a', 'z']))).toBe(true);
  });

  it('false when every edge of the document is known, and for a document with no edges', () => {
    expect(holdsOrphans(doc, new Set(['a', 'b', 'z']))).toBe(false);
    expect(holdsOrphans(emptyContractsFile('sch_1'), new Set())).toBe(false);
  });

  it('an unknown edge with an empty list has nothing to lose', () => {
    const bare: ContractsFile = { ...emptyContractsFile('sch_1'), edges: { gone: [] } };

    expect(holdsOrphans(bare, new Set())).toBe(false);
  });
});
