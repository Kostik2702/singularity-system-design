import { describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { ContractsSlice } from '@/common/types/features/contracts/slice';
import type { Contract } from '@/common/types/model/contracts/contract';
import { emptyContractsFile } from '@/model';
import { createNode } from '@/model/fixtures-graph';
import { createContractsSliceSnapshot } from './slice';
import { createEdge, newStore } from './test-support';

function message(id: string, direction = 'forward'): Contract {
  return { id, form: 'async', name: 'Paid', channel: 'billing', direction } as Contract;
}

/** The slice of the link `e1`, taken before and after a command on the other link of the queue. */
function sliceAround(others: Contract[], change: (store: EditorStore) => void) {
  const store = newStore(
    [createNode('s1', 'service'), createNode('q', 'queue'), createNode('s2', 'service')],
    [
      createEdge({ id: 'e1', type: 'async', from: 's1', to: 'q' }),
      createEdge({ id: 'e2', type: 'async', from: 'q', to: 's2' }),
    ],
    { e1: [message('m1')], e2: others },
  );
  const snapshot = createContractsSliceSnapshot(store, { kind: 'edge', edgeId: 'e1' });
  const before = snapshot();

  change(store);
  const after = snapshot();

  return { before, after };
}

function rolesOf(slice: ContractsSlice): string[] | undefined {
  return slice.queue?.groups?.[0]?.copies.map((copy) => `${copy.contractId}:${copy.role}`);
}

function setDirection(direction: string): (store: EditorStore) => void {
  return (store) => {
    store.getState().dispatch({
      type: 'setContractValue',
      edgeId: 'e2',
      contractId: 'm2',
      path: ['direction'],
      value: direction,
    });
  };
}

/** The file read again without the other copy; the schema stays the very same object. */
function reloadWithoutOther(store: EditorStore): void {
  store.getState().releaseContracts();
  const token = store.getState().beginContractsLoad();
  const doc = { ...emptyContractsFile('sch_1'), edges: { e1: [message('m1')] } };

  store.getState().settleContractsLoad(token, { kind: 'doc', doc });
}

describe('the queue group of the contracts slice follows the other links', () => {
  it('loses the message that is gone from another link', () => {
    const { before, after } = sliceAround([message('m2')], reloadWithoutOther);

    expect(rolesOf(before)).toEqual(['m1:publishes', 'm2:reads']);
    expect(rolesOf(after)).toEqual(['m1:publishes']);
  });

  it('gains the message that joins the queue on another link', () => {
    const { before, after } = sliceAround([message('m2', 'sideways')], setDirection('forward'));

    expect(rolesOf(before)).toEqual(['m1:publishes']);
    expect(rolesOf(after)).toEqual(['m1:publishes', 'm2:reads']);
  });

  it('takes the new role of the copy on another link', () => {
    const { after } = sliceAround([message('m2')], setDirection('backward'));

    expect(rolesOf(after)).toEqual(['m1:publishes', 'm2:publishes']);
  });
});
