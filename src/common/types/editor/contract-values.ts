import type { ValueOf } from '@/common/types/shared/value-of';
import type { CONTRACT_VALUE_KIND } from '@/common/constants/editor/contract-value-kind';
import type { ContractFormKey } from '@/common/types/model/contracts/contract';

/**
 * The `KINDS` table of `editor/core` mirrors the Zod forms without importing them, to keep that heavy
 * entry out of the core. Enumerations are `text` here, as in the forms; only a direction is closed.
 */
export type ContractValueKind = ValueOf<typeof CONTRACT_VALUE_KIND>;

export type ContractValueCheck = (value: unknown) => boolean;

export interface ContractFormRules {
  form: ContractFormKey;
  requiredKeys: readonly string[];
}
