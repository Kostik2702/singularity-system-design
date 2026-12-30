import { enablePatches } from 'immer';
import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { createHttpEntry, createMessage } from '@/model/fixtures-contracts';
import { moveContractPart, removeContractPart, setContractValue } from './ops';
import { graph, docOf, run, expectRejected, list } from './testing/documents';

enablePatches();

describe('an id that repeats inside one list', () => {
  const two = () =>
    docOf({
      web: [
        createHttpEntry('h', {
          responses: [
            { id: 'p', status: 200 },
            { id: 'p', status: 500 },
          ],
        }),
      ],
    });
  const at = { edgeId: 'web', contractId: 'h', path: ['responses'] };
  const responses = (doc: ContractsFile) => list(doc, 'web')[0]!['responses'];

  it('a number names the part by its place: it is removed and moved, the earlier one stays', () => {
    let removed: ContractsFile | undefined;

    expect(() => {
      removed = run(two(), (draft) => removeContractPart(draft, graph, { ...at, partId: 1 }));
    }).not.toThrow();

    expect(responses(removed!)).toEqual([{ id: 'p', status: 200 }]);
    const moved = run(two(), (draft) =>
      moveContractPart(draft, graph, { ...at, partId: 1, to: 0 }),
    );

    expect(responses(moved)).toEqual([
      { id: 'p', status: 500 },
      { id: 'p', status: 200 },
    ]);
  });

  it.each([2, -1, 0.5, Number.NaN])('the place %s is not in the list: invalid_path', (place) => {
    expectRejected(two(), 'invalid_path', (draft) =>
      removeContractPart(draft, graph, { ...at, partId: place }),
    );
    expectRejected(two(), 'invalid_path', (draft) =>
      moveContractPart(draft, graph, { ...at, partId: place, to: 0 }),
    );
  });

  it('a text is always an id, and the destination is checked as before', () => {
    expectRejected(two(), 'part_not_found', (draft) =>
      removeContractPart(draft, graph, { ...at, partId: '1' }),
    );
    expectRejected(two(), 'invalid_position', (draft) =>
      moveContractPart(draft, graph, { ...at, partId: 1, to: 2 }),
    );
    expectRejected(two(), 'invalid_path', (draft) =>
      removeContractPart(draft, graph, { ...at, path: ['errors'], partId: 0 }),
    );
  });

  it('the copies of a message get the change at the same place, whatever their ids are', () => {
    const part = (id: string, name: string) => ({ id, name, type: 'string' });
    const payload = (left: string, right: string) => [part(left, 'one'), part(right, 'two')];
    const doc = docOf({
      out: [
        createMessage('m1', 'Order', {
          direction: 'forward',
          extra: { payload: payload('x', 'y') },
        }),
      ],
      in: [
        createMessage('m2', 'Order', {
          direction: 'forward',
          extra: { payload: payload('p', 'p') },
        }),
      ],
    });
    let next: ContractsFile | undefined;

    expect(() => {
      next = run(doc, (draft) =>
        removeContractPart(draft, graph, {
          edgeId: 'in',
          contractId: 'm2',
          path: ['payload'],
          partId: 1,
        }),
      );
    }).not.toThrow();

    expect(list(next!, 'out')[0]!['payload']).toEqual([part('x', 'one')]);
    expect(list(next!, 'in')[0]!['payload']).toEqual([part('p', 'one')]);
  });

  /** The contracts whose `example` is the new text, as `edge[place]`: the records the command wrote to. */
  const written = (
    edges: Record<string, unknown[]>,
    edit: { edgeId: string; contractId: string },
  ) => {
    const next = run(docOf(edges), (draft) =>
      setContractValue(draft, graph, { ...edit, path: ['example'], value: 'new' }),
    );

    return Object.keys(next.edges).flatMap((edgeId) =>
      list(next, edgeId).flatMap((contract, i) =>
        (contract as { example?: string } | null)?.example === 'new' ? [`${edgeId}[${i}]`] : [],
      ),
    );
  };

  const message = (id: string, name: string, example: string) =>
    createMessage(id, name, { direction: 'forward', extra: { example } });

  it('the first record of a repeated contract id is not written into the group of the repeat', () => {
    const edges = {
      out: [message('m2', 'Order', 'B')],
      in: [message('m1', 'Order', 'A'), message('m1', 'Order', 'B')],
    };

    expect(written(edges, { edgeId: 'in', contractId: 'm1' })).toEqual(['in[0]']);
  });

  it('a copy that is a repeat is written at its place in the list of the edge', () => {
    const edges = {
      out: [null, message('m1', 'Paid', 'A'), message('m1', 'Order', 'B')],
      in: [message('m2', 'Order', 'B')],
    };
    const next = written(edges, { edgeId: 'in', contractId: 'm2' });

    expect(next).toEqual(['out[2]', 'in[0]']);
  });

  it('a first record that is no message keeps its edit to itself', () => {
    const edges = {
      out: [createHttpEntry('m1'), message('m1', 'Order', 'B')],
      in: [message('m2', 'Order', 'B')],
    };

    expect(written(edges, { edgeId: 'out', contractId: 'm1' })).toEqual(['out[0]']);
  });
});
