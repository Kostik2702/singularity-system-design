/**
 * What a key of a contract holds. The `KINDS` table of `editor/core` follows the Zod forms of `model/contracts/forms` without importing
 * them: the heavy entry point stays out of the editor core (FR-124). The enumerations of the forms (HTTP method,
 * gRPC call and status, data operation, field type) are plain text there, so they are `text` here; only the
 * direction of a message is a closed enumeration.
 */
export type ContractValueKind = 'text' | 'boolean' | 'number' | 'direction' | 'list' | 'object';

export type ContractValueCheck = (value: unknown) => boolean;
