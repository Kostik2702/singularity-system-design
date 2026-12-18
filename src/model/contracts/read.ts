import { CONTRACT_FORMS, isFormKey } from './forms/registry';
import { contractsOf, type ContractsFile } from './file';
import type { Contract } from './types';

export type ContractRead =
  | { known: true; contract: Contract }
  | { known: false; raw: unknown; reason: 'unknown_form' | 'invalid' | 'duplicate_id' };

/**
 * Full check of one contract by its form. A contract of an unknown form and a damaged one come back as
 * the very object that was passed in, so the writer can put it back byte for byte (FR-95).
 */
export function readContract(raw: unknown): ContractRead {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { known: false, raw, reason: 'invalid' };
  }
  const form = (raw as { form?: unknown }).form;
  if (typeof form !== 'string') return { known: false, raw, reason: 'invalid' };
  if (!isFormKey(form)) return { known: false, raw, reason: 'unknown_form' };
  const parsed = CONTRACT_FORMS[form].schema.safeParse(raw);
  return parsed.success
    ? { known: true, contract: parsed.data as Contract }
    : { known: false, raw, reason: 'invalid' };
}

/** Все контракты связи; повтор id внутри связи — второй и далее `duplicate_id`. */
export function readEdgeContracts(doc: ContractsFile, edgeId: string): readonly ContractRead[] {
  const seen = new Set<string>();
  return contractsOf(doc, edgeId).map((raw) => {
    const read = readContract(raw);
    const id = (read.known ? read.contract : (read.raw as { id?: unknown } | null))?.id;
    if (typeof id !== 'string' || id === '') return read;
    if (seen.has(id)) return { known: false, raw, reason: 'duplicate_id' };
    seen.add(id);
    return read;
  });
}
