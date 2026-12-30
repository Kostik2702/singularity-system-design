import { enablePatches, produceWithPatches, type Draft } from 'immer';
import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { createField, createHttpEntry } from '@/model/fixtures-contracts';
import { addContractPart, moveContractPart, removeContractPart } from './ops';
import { graph, docOf, run, expectRejected, list } from './testing/documents';

enablePatches();

describe('parts: addContractPart, removeContractPart, moveContractPart', () => {
  const doc = docOf({
    web: [
      createHttpEntry('a', {
        body: [createField('f1'), createField('f2'), createField('f3')],
        responses: [{ id: 'r1', status: 200 }],
      }),
    ],
  });
  const at = (path: (string | number | { id: string })[]) => ({
    edgeId: 'web',
    contractId: 'a',
    path,
  });

  it('adds at the end of a list; a list that does not exist is created', () => {
    const next = run(doc, (draft) =>
      addContractPart(draft, graph, { ...at(['body']), part: createField('f4') }),
    );

    expect((list(next, 'web')[0]!['body'] as { id: string }[]).map((part) => part.id)).toEqual([
      'f1',
      'f2',
      'f3',
      'f4',
    ]);
    const created = run(doc, (draft) =>
      addContractPart(draft, graph, { ...at(['query']), part: createField('q1') }),
    );

    expect(list(created, 'web')[0]!['query']).toEqual([createField('q1')]);
    const nested = run(doc, (draft) =>
      addContractPart(draft, graph, {
        ...at(['responses', { id: 'r1' }, 'headers']),
        part: createField('h1'),
      }),
    );

    expect(JSON.stringify(nested)).toContain('"headers":[{"id":"h1"');
  });

  it('removes a part by id; the last one leaves an empty list', () => {
    const next = run(doc, (draft) =>
      removeContractPart(draft, graph, { ...at(['body']), partId: 'f2' }),
    );

    expect((list(next, 'web')[0]!['body'] as { id: string }[]).map((part) => part.id)).toEqual([
      'f1',
      'f3',
    ]);
    const last = run(doc, (draft) =>
      removeContractPart(draft, graph, { ...at(['responses']), partId: 'r1' }),
    );

    expect(list(last, 'web')[0]!['responses']).toEqual([]);
  });

  it('moves a part to an index of its list', () => {
    const next = run(doc, (draft) =>
      moveContractPart(draft, graph, { ...at(['body']), partId: 'f1', to: 2 }),
    );

    expect((list(next, 'web')[0]!['body'] as { id: string }[]).map((part) => part.id)).toEqual([
      'f2',
      'f3',
      'f1',
    ]);
    const [same, patches] = produceWithPatches(doc, (draft) =>
      moveContractPart(draft, graph, { ...at(['body']), partId: 'f2', to: 1 }),
    );

    expect(patches).toEqual([]);
    expect(same).toBe(doc);
  });

  const refusedPartSteps = () =>
    [
      [
        'duplicate_id',
        (draft: Draft<ContractsFile>) =>
          addContractPart(draft, graph, { ...at(['body']), part: createField('f2') }),
      ],
      [
        'invalid_id',
        (draft: Draft<ContractsFile>) =>
          addContractPart(draft, graph, { ...at(['body']), part: { id: '' } }),
      ],
      [
        'invalid_path',
        (draft: Draft<ContractsFile>) =>
          addContractPart(draft, graph, { ...at([]), part: createField('x') }),
      ],
      [
        'invalid_path',
        (draft: Draft<ContractsFile>) =>
          addContractPart(draft, graph, { ...at(['method']), part: createField('x') }),
      ],
      [
        'invalid_path',
        (draft: Draft<ContractsFile>) =>
          addContractPart(draft, graph, { ...at(['body', 0]), part: createField('x') }),
      ],
      [
        'invalid_path',
        (draft: Draft<ContractsFile>) =>
          addContractPart(draft, graph, { ...at([0]), part: createField('x') }),
      ],
      [
        'part_not_found',
        (draft: Draft<ContractsFile>) =>
          addContractPart(draft, graph, {
            ...at(['responses', { id: 'zz' }, 'body']),
            part: createField('x'),
          }),
      ],
      [
        'part_not_found',
        (draft: Draft<ContractsFile>) =>
          removeContractPart(draft, graph, { ...at(['body']), partId: 'zz' }),
      ],
      [
        'part_not_found',
        (draft: Draft<ContractsFile>) =>
          removeContractPart(draft, graph, { ...at(['query']), partId: 'f1' }),
      ],
      [
        'part_not_found',
        (draft: Draft<ContractsFile>) =>
          moveContractPart(draft, graph, { ...at(['body']), partId: 'zz', to: 0 }),
      ],
      [
        'invalid_position',
        (draft: Draft<ContractsFile>) =>
          moveContractPart(draft, graph, { ...at(['body']), partId: 'f1', to: 3 }),
      ],
      [
        'contract_not_found',
        (draft: Draft<ContractsFile>) =>
          addContractPart(draft, graph, {
            edgeId: 'web',
            contractId: 'zz',
            path: ['body'],
            part: createField('x'),
          }),
      ],
    ] as const;

  it('rejects: a taken or bad id, a path that is no list, a part or a place that is not there', () => {
    for (const [code, recipe] of refusedPartSteps()) {
      expectRejected(doc, code, recipe);
    }
  });
});
