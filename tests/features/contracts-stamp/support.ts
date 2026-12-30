import { http } from '@tests/editor/session-contracts/support';

export type StampBackend = 'memory' | 'disk';

export function addHttpContract(
  open: () => { store: { getState(): { dispatch(action: unknown): void } } },
  id: string,
) {
  open()
    .store.getState()
    .dispatch({ type: 'addContract', edgeId: 'e1', contract: http(id) });
}
