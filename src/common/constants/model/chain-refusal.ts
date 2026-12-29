/** Why two edges are not a chain. */
export const CHAIN_REFUSAL = {
  notAsync: 'notAsync',
  noCommonEnd: 'noCommonEnd',
  commonNotQueue: 'commonNotQueue',
  sameParticipant: 'sameParticipant',
  otherIsQueue: 'otherIsQueue',
  selfLoop: 'selfLoop',
} as const;
