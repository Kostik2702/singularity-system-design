/** The phases of a window that is loaded on demand. */
export const LAZY_PHASE = {
  idle: 'idle',
  failed: 'failed',
  retrying: 'retrying',
  swap: 'swap',
  ready: 'ready',
} as const;
