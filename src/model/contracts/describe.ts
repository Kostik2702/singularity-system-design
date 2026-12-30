import type { ContractRead } from '@/common/types/model/contracts/contract-read';
import type { ContractDescription } from '@/common/types/model/contracts/description';
import { formOfEdgeType } from './common';
import { formDefinitionOf } from './forms/registry';

function isJson(text: string): boolean {
  try {
    JSON.parse(text);

    return true;
  } catch {
    return false;
  }
}

// The list row is described again on every key press while a big example does not change, so the verdict
// on a long text is kept by the text. A short one is parsed again, which costs less than keeping it.
const LONG_EXAMPLE = 1024;
const KEPT_VERDICTS = 16;
const verdicts = new Map<string, boolean>();

function isJsonCached(text: string): boolean {
  if (text.length < LONG_EXAMPLE) {
    return isJson(text);
  }

  const isKnown = verdicts.get(text);

  if (isKnown !== undefined) {
    return isKnown;
  }

  const isValidJson = isJson(text);

  if (verdicts.size >= KEPT_VERDICTS) {
    verdicts.delete(verdicts.keys().next().value as string);
  }

  verdicts.set(text, isValidJson);

  return isValidJson;
}

function nonBlankString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/** Derived, never stored. An unknown `edgeType` means the generic form. */
export function describeContract(read: ContractRead, edgeType: string): ContractDescription {
  if (!read.isKnown) {
    // A contract that cannot be read is shown by its name, read-only; the form key tells what it was
    const raw =
      typeof read.raw === 'object' && read.raw !== null
        ? (read.raw as Record<string, unknown>)
        : {};

    return {
      title: nonBlankString(raw.title),
      signature: nonBlankString(raw.form) ?? '',
      outcomes: { ok: [], errors: [] },
      flow: null,
      flags: {
        isIncomplete: false,
        hasFormMismatch: false,
        hasBrokenExample: false,
        isUnknownForm: true,
      },
      missing: [],
      warnings: [],
    };
  }

  const contract = read.contract;
  const formDefinition = formDefinitionOf(contract);
  const signature = formDefinition.signature(contract);
  const missing = formDefinition.missing(contract);

  return {
    title: nonBlankString(contract.title) ?? nonBlankString(signature),
    signature,
    outcomes: formDefinition.outcomes(contract),
    flow: formDefinition.flow(contract),
    flags: {
      isIncomplete: missing.length > 0,
      hasFormMismatch: contract.form !== formOfEdgeType(edgeType),
      hasBrokenExample: formDefinition.examples(contract).some((text) => !isJsonCached(text)),
      isUnknownForm: false,
    },
    missing,
    warnings: formDefinition.warnings(contract),
  };
}
