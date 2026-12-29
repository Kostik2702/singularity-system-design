import type {
  ContractFlow,
  ContractOutcomes,
  MissingContractPart,
  ContractWarning,
} from './contract-form';

export interface ContractDescription {
  title: string | null; // null → «Новый контракт» из интерфейса
  signature: string;
  outcomes: ContractOutcomes;
  /** null у незнакомой и повреждённой формы: строка без стрелок, только подпись «незнакомая форма». */
  flow: ContractFlow | null;
  flags: ContractDescriptionFlags;
  missing: readonly MissingContractPart[];
  warnings: readonly ContractWarning[];
}

export interface ContractDescriptionFlags {
  incomplete: boolean;
  formMismatch: boolean;
  exampleNotJson: boolean;
  unknownForm: boolean;
}
