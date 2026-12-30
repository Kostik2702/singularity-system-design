import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractRead, UncheckedContract } from '@/common/types/model/contracts/contract-read';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { CONTRACT_READ_ERROR } from '@/common/constants/model/contracts/contract-read-error';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import { isExactNumber } from './exact-number';
import { CONTRACT_FORMS, isFormKey } from './forms/registry';
import { contractsOf } from './file';

/**
 * Records of the document are never changed in place, so a result lives as long as its record: an edit of
 * one record of a big edge reads that one again only.
 */
const readCache = new WeakMap<object, ContractRead>();

/** An unknown or damaged contract comes back as the very object passed in, so it is written back unchanged. */
export function readContract(raw: unknown): ContractRead {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { isKnown: false, raw, reason: CONTRACT_READ_ERROR.invalid };
  }

  const cached = readCache.get(raw);

  if (cached !== undefined) {
    return cached;
  }

  const read = readUncached(raw);

  readCache.set(raw, read);

  return read;
}

// A part whose keys are all optional takes the mark of an exact number for an empty part: that is a damaged one too.
function hasNumberAsPart(raw: Record<string, unknown>): boolean {
  if (isExactNumber(raw['responsibility'])) {
    return true;
  }

  return (
    raw['form'] === EDGE_TYPE.grpc &&
    (isExactNumber(raw['request']) || isExactNumber(raw['response']))
  );
}

function readUncached(raw: object): ContractRead {
  const form = (raw as Pick<UncheckedContract, 'form'>).form;

  if (typeof form !== 'string') {
    return { isKnown: false, raw, reason: CONTRACT_READ_ERROR.invalid };
  }

  if (!isFormKey(form)) {
    return { isKnown: false, raw, reason: CONTRACT_READ_ERROR.unknownForm };
  }

  const parsed = CONTRACT_FORMS[form].schema.safeParse(raw);

  return parsed.success && !hasNumberAsPart(raw as Record<string, unknown>)
    ? { isKnown: true, contract: parsed.data as Contract }
    : { isKnown: false, raw, reason: CONTRACT_READ_ERROR.invalid };
}

/** A second and further repeat of an id inside the edge is `duplicate_id`. */
export function readEdgeContracts(doc: ContractsFile, edgeId: string): readonly ContractRead[] {
  const seen = new Set<string>();

  return contractsOf(doc, edgeId).map((raw) => {
    const read = readContract(raw);
    const id = (read.isKnown ? read.contract : (read.raw as Pick<UncheckedContract, 'id'> | null))
      ?.id;

    if (typeof id !== 'string' || id === '') {
      return read;
    }

    if (seen.has(id)) {
      return { isKnown: false, raw, reason: CONTRACT_READ_ERROR.duplicateId };
    }

    seen.add(id);

    return read;
  });
}
