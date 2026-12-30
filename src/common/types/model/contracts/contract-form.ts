import type * as zod from 'zod/mini';
import type { SchemaEdge } from '@/common/types/model/schema/schema';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { CONTRACT_FLOW_TONE } from '@/common/constants/model/contracts/contract-flow-tone';
import type { EdgeEndKey, MessageDirection, Contract, ContractFormKey } from './contract';
import type { ContractPath } from './contract-path';

export interface ContractCreateContext {
  edge: Pick<SchemaEdge, 'id' | 'type' | 'from' | 'to'>;
  /** The queue end when exactly one end of the edge is a Queue, else null. */
  queueEnd: EdgeEndKey | null;
  newId: () => string;
}

export type MissingContractPart = string; // A key of a required part: 'method', 'path', 'service', …

export interface ContractWarning {
  code: string; // 'path_no_slash' | 'duplicate_field' | 'status_range' | 'duplicate_message' | 'queue_conflict' | …
  /** A number is the place of a repeat of a part id (part-step.ts). */
  path: ContractPath;
  params?: Readonly<Record<string, string | number>>;
}

/** `neutral` is HTTP 1xx and 3xx. */
export type ContractFlowTone = ValueOf<typeof CONTRACT_FLOW_TONE>;

export interface ContractFlowTag {
  text: string;
  tone: ContractFlowTone;
}

/** Read by the list row and by `Sequence` of the detail. Directions are relative to the edge arrow. */
export interface ContractFlow {
  /**
   * HTTP `POST /path`, gRPC `Method(Request)`, WebSocket the first message, Async `Name @ channel`,
   * Data `operation object`, Generic the operation.
   */
  request: ContractFlowRequest;
  /** At most one arrow per direction. Tags are complete, in code order: the view does the `+N` cut. */
  arrows: readonly ContractFlowArrow[];
}

export interface ContractFlowRequest {
  label: string;
  direction: MessageDirection;
  isDashed: boolean;
  isStream: boolean;
}

export interface ContractFlowArrow {
  direction: MessageDirection;
  isStream: boolean;
  tags: readonly ContractFlowTag[];
}

export interface ContractFormDefinition<FormContract extends Contract> {
  key: FormContract['form'];
  schema: zod.ZodMiniType<FormContract>;
  create(context: ContractCreateContext): FormContract;
  signature(contract: FormContract): string;
  outcomes(contract: FormContract): ContractOutcomes;
  flow(contract: FormContract): ContractFlow; // The table of steps of a schema: docs/contracts/ux.md
  missing(contract: FormContract): readonly MissingContractPart[];
  /**
   * `duplicate_message` and `queue_conflict` are warnings of the edge, not of one contract: this method
   * never raises them.
   */
  warnings(contract: FormContract): readonly ContractWarning[];
  examples(contract: FormContract): readonly string[]; // The texts checked for `hasBrokenExample`
}

export interface ContractOutcomes {
  ok: readonly string[];
  errors: readonly string[];
}

export type ContractOfForm<Key extends ContractFormKey> = Extract<Contract, Record<'form', Key>>;

export type ContractFormTable = {
  readonly [Form in ContractFormKey]: ContractFormDefinition<ContractOfForm<Form>>;
};
