import type { REQUIRED_PART_KEYS } from '../../../../model/contracts/required';

export type ContractPartKind = keyof typeof REQUIRED_PART_KEYS;

export type ContractPathStep = string | number | { id: string };
