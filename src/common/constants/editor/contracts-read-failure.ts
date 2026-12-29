/** Why the contracts are blocked or were not read. */
export const CONTRACTS_READ_FAILURE = {
  missing: 'missing',
  corrupt: 'corrupt',
  newerVersion: 'newer_version',
  foreign: 'foreign',
  io: 'io',
  conflict: 'conflict',
} as const;
