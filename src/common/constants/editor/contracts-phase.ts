/** The states of the contracts document in the store. */
export const CONTRACTS_PHASE = {
  unloaded: 'unloaded',
  loading: 'loading',
  ready: 'ready',
  blocked: 'blocked',
} as const;
