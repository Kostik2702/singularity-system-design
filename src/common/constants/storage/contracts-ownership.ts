/** Whose contracts file lies at the place of a schema. */
export const CONTRACTS_OWNERSHIP = {
  foreign: 'foreign',
  absent: 'absent',
  ours: 'ours',
  unsure: 'unsure',
  leftover: 'leftover',
} as const;
