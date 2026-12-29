import type { ValueOf } from '@/common/types/shared/value-of';
import type { CONTRACT_VALUE_KIND } from '@/common/constants/editor/contract-value-kind';
import type { ContractFormKey } from '@/common/types/model/contracts/contract';

/**
 * What a key of a contract holds. The `KINDS` table of `editor/core` follows the Zod forms of `model/contracts/forms` without importing
 * them: the heavy entry point stays out of the editor core (FR-124). The enumerations of the forms (HTTP method,
 * gRPC call and status, data operation, field type) are plain text there, so they are `text` here; only the
 * direction of a message is a closed enumeration.
 */
export type ContractValueKind = ValueOf<typeof CONTRACT_VALUE_KIND>;

export type ContractValueCheck = (value: unknown) => boolean;

/** What a whole contract of one form is judged by. */
export interface ContractFormRules {
  form: ContractFormKey;
  requiredKeys: readonly string[];
}
