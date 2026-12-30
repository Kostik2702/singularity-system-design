import type {
  ContractFlow,
  ContractOutcomes,
  MissingContractPart,
  ContractWarning,
} from './contract-form';

export interface ContractDescription {
  title: string | null; // `null`: the interface shows "New contract"
  signature: string;
  outcomes: ContractOutcomes;
  /** `null` for an unknown or damaged form: the row has no arrows, only the "unknown form" label. */
  flow: ContractFlow | null;
  flags: ContractDescriptionFlags;
  missing: readonly MissingContractPart[];
  warnings: readonly ContractWarning[];
}

export interface ContractDescriptionFlags {
  isIncomplete: boolean;
  hasFormMismatch: boolean;
  hasBrokenExample: boolean;
  isUnknownForm: boolean;
}
