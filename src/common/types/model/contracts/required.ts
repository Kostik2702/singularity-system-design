import type { REQUIRED_PART_KEYS } from '../../../../model/contracts/required';
import type { ContractPartStep } from './contract-path';

export type ContractPartKind = keyof typeof REQUIRED_PART_KEYS;

export type ContractPathStep = string | number | ContractPartStep;
