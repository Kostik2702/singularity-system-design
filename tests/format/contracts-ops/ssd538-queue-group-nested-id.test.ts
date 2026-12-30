// SSD-538 (witness G9c of the SSD-534 check of SSD-526): grouping of queue messages is strict by data; only the `id`
// of a list item (a part) is left out. An `id` of an object that sits INSIDE a part (not a list item itself) is data:
// copies differing only there are other groups and conflict. Expectations come from the owner decision, not from queue.ts.
import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import { queueMessages } from '@/model/contracts';

type Raw = Record<string, unknown>;
const graph = {
  nodes: [
    { id: 'a', type: 'service', name: 'a' },
    { id: 'b', type: 'service', name: 'b' },
    { id: 'c', type: 'service', name: 'c' },
    { id: 'Q', type: 'queue', name: 'Q' },
  ],
  edges: [
    { id: 'ea', type: 'async', from: { node: 'a' }, to: { node: 'Q' } },
    { id: 'eb', type: 'async', from: { node: 'Q' }, to: { node: 'b' } },
    { id: 'ec', type: 'async', from: { node: 'c' }, to: { node: 'Q' } },
  ],
} as unknown as SchemaGraph;

function field(id: string, extra: Raw = {}): Raw {
  return { id, name: 'id', type: 'string', ...extra };
}

function message(id: string, direction: string, payload: Raw[]): Raw {
  return {
    id,
    form: 'async',
    name: 'Created',
    channel: 'orders',
    direction,
    description: 'd',
    payload,
  };
}

/** a publishes, b reads, c publishes; every part id differs per copy; `extra` is added to the part by copy letter. */
function three(extra: (path: string) => Raw): ContractsFile {
  return {
    version: 1,
    schema: 'sch',
    edges: {
      ea: [message('ma', 'forward', [field('A1', extra('A'))])],
      eb: [message('mb', 'backward', [field('B1', extra('B'))])],
      ec: [message('mc', 'forward', [field('C1', extra('C'))])],
    },
  } as unknown as ContractsFile;
}

function groupsOf(doc: ContractsFile) {
  return queueMessages(graph, doc, 'Q').map((group) => ({
    copies: group.copies.map((copy) => `${copy.edgeId}/${copy.contractId}`).sort(),
    conflict: group.hasConflict,
  }));
}

describe('queue grouping: an id inside a part is data (SSD-538, G9c)', () => {
  it('control: equal data, only the part ids differ -> one group, no conflict', () => {
    expect(groupsOf(three(() => ({})))).toEqual([
      { copies: ['ea/ma', 'eb/mb', 'ec/mc'], conflict: false },
    ]);
  });

  it('control: an equal nested object with an equal id -> still one group', () => {
    expect(groupsOf(three(() => ({ meta: { id: 'same' } })))).toEqual([
      { copies: ['ea/ma', 'eb/mb', 'ec/mc'], conflict: false },
    ]);
  });

  it('G9c: nested object (not a list item) with another id in copy C -> C is another group, both conflict', () => {
    const doc = three((path) => ({ meta: { id: path === 'C' ? 'C' : 'A' } }));

    expect(groupsOf(doc)).toEqual([
      { copies: ['ea/ma', 'eb/mb'], conflict: true },
      { copies: ['ec/mc'], conflict: true },
    ]);
  });
});
