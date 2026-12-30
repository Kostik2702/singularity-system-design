// The graph and the documents of the suites where part and contract ids repeat.
import { applyPatches, produceWithPatches } from 'immer';
import { expect } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import { emptyContractsFile, partAddresses } from '@/model/contracts';
import { serializeContracts } from '@/storage/serialization';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { createNode, createEdgeBetween } from '@/model/fixtures-graph';

export const graph = {
  nodes: [
    createNode('s1', 'service'),
    createNode('q', 'queue'),
    createNode('s2', 'service'),
    createNode('s3', 'service'),
  ],
  edges: [
    createEdgeBetween('e1', 'async', { from: 's1', to: 'q' }),
    createEdgeBetween('e2', 'async', { from: 'q', to: 's2' }),
    createEdgeBetween('e3', 'async', { from: 'q', to: 's3' }),
    createEdgeBetween('web', 'http', { from: 's1', to: 's2' }),
  ],
} as unknown as SchemaGraph;

export function docOf(edges: Record<string, unknown[]>): ContractsFile {
  return { ...emptyContractsFile('sch_1'), edges } as ContractsFile;
}

/** Also checks that undo and redo restore the content and the file text exactly */
export function run(doc: ContractsFile, op: (draft: ContractsFile) => void): ContractsFile {
  const [next, patches, inverse] = produceWithPatches(doc, (draft) => {
    op(draft as ContractsFile);
  });
  const undone = applyPatches(next, inverse);

  expect(undone).toEqual(doc);
  expect(serializeContracts(undone)).toBe(serializeContracts(doc));
  expect(applyPatches(undone, patches)).toEqual(next);

  return next;
}

/** `p:A` is a part with id `p` and content A, kept in `mark` */
export function parts(spec: string, extra: (mark: string) => RawRecord = () => ({})): RawRecord[] {
  return spec
    .split(' ')
    .filter((text) => text !== '')
    .map((text) => {
      const [id, mark] = text.split(':') as [string, string];

      return { id, name: `n${mark}`, type: 'string', mark, ...extra(mark) };
    });
}

export function show(list: unknown): string {
  return (list as RawRecord[])
    .map((part) => `${String(part['id'])}:${String(part['mark'])}`)
    .join(' ');
}

/** The address the screen builds for the part at `place` */
export function getAddress(list: unknown, place: number) {
  return partAddresses((list as RawRecord[]).map((part) => part['id'] as string))[place]!;
}

export function http(extra: RawRecord): RawRecord {
  return { id: 'h', form: 'http', method: 'GET', path: '/x', ...extra };
}

export function at(doc: ContractsFile, edgeId: string, place = 0) {
  return (doc.edges[edgeId] as unknown as RawRecord[])[place]!;
}
