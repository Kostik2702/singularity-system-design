import type { ContractFlow, MissingContractPart, ContractWarning } from './contract-form';

export interface ContractDescription {
  title: string | null; // null → «Новый контракт» из интерфейса
  signature: string;
  outcomes: { ok: readonly string[]; errors: readonly string[] };
  /** null у незнакомой и повреждённой формы: строка без стрелок, только подпись «незнакомая форма». */
  flow: ContractFlow | null;
  flags: {
    incomplete: boolean;
    formMismatch: boolean;
    exampleNotJson: boolean;
    unknownForm: boolean;
  };
  missing: readonly MissingContractPart[];
  warnings: readonly ContractWarning[];
}
