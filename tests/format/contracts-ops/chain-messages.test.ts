// `chainMessages`: which messages of a chain go first and second.
import { enablePatches } from 'immer';
import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { chainMessages } from '@/model/contracts';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { createNode, createEdgeBetween } from '@/model/fixtures-graph';
import { graphOf, file } from './op-runs';

enablePatches();

interface Titled {
  id: string;
  name: string;
}

function firstPublisher({ id, name }: Titled, channel = 'c', extra: RawRecord = {}) {
  return {
    id,
    form: 'async',
    name,
    channel,
    direction: 'forward',
    ...extra,
  };
}

function secondPublisher({ id, name }: Titled, channel = 'c', extra: RawRecord = {}) {
  return {
    id,
    form: 'async',
    name,
    channel,
    direction: 'backward',
    ...extra,
  };
}

function read2({ id, name }: Titled, channel = 'c', extra: RawRecord = {}) {
  return {
    id,
    form: 'async',
    name,
    channel,
    direction: 'forward',
    ...extra,
  };
}

function read1({ id, name }: Titled, channel = 'c', extra: RawRecord = {}) {
  return {
    id,
    form: 'async',
    name,
    channel,
    direction: 'backward',
    ...extra,
  };
}

function chainDoc(): ContractsFile {
  return file({
    ab: [
      firstPublisher({ id: 'a1', name: 'b' }),
      firstPublisher({ id: 'a2', name: 'Z' }),
      firstPublisher({ id: 'a3', name: 'onlyHere' }),
      firstPublisher({ id: 'a4', name: 'bothPub' }),
      read1({ id: 'a5', name: 'bothRead' }),
      firstPublisher({ id: 'a6', name: '𝒜' }),
      firstPublisher({ id: 'a7', name: '�' }),
      firstPublisher({ id: 'a8', name: 'b' }, 'a'),
      firstPublisher({ id: 'a9', name: 'diff' }, 'c', { description: 'x' }),
      read1({ id: 'a10', name: 'rev' }),
    ],
    qb: [
      read2({ id: 'b1', name: 'b' }),
      read2({ id: 'b2', name: 'Z' }),
      secondPublisher({ id: 'b4', name: 'bothPub' }),
      read2({ id: 'b5', name: 'bothRead' }),
      read2({ id: 'b6', name: '𝒜' }),
      read2({ id: 'b7', name: '�' }),
      read2({ id: 'b8', name: 'b' }, 'a'),
      read2({ id: 'b9', name: 'diff' }, 'c', { description: 'y' }),
      secondPublisher({ id: 'b10', name: 'rev' }),
    ],
    cq: [read2({ id: 'c1', name: 'onlyHere' })],
  });
}

describe('chainMessages', () => {
  const graph = graphOf(
    [
      createNode('A', 'service'),
      createNode('B', 'service'),
      createNode('C', 'service'),
      createNode('Q', 'queue'),
    ],
    [
      createEdgeBetween('ab', 'async', { from: 'A', to: 'Q' }),
      createEdgeBetween('qb', 'async', { from: 'Q', to: 'B' }),
      createEdgeBetween('cq', 'async', { from: 'C', to: 'Q' }),
    ],
  );

  it('pairs only, order by name then channel by code points, conflicts', () => {
    const doc = chainDoc();

    const out = chainMessages(graph, doc, { kind: 'chain', queueId: 'Q', edges: ['ab', 'qb'] });

    expect(
      out.items.map(
        (item) =>
          `${item.key.name}@${item.key.channel}:${item.publisher.contractId}>${item.reader.contractId}`,
      ),
    ).toEqual([
      'Z@c:a2>b2',
      'b@a:a8>b8',
      'b@c:a1>b1',
      'diff@c:a9>b9',
      'rev@c:b10>a10',
      '�@c:a7>b7',
      '𝒜@c:a6>b6',
    ]);
    expect(out.conflicts).toBe(1);
    expect(out.items[0]!.publisher).toEqual({
      edgeId: 'ab',
      contractId: 'a2',
      participantId: 'A',
      role: 'publishes',
    });
  });
});
