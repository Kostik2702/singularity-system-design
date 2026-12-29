import type { ContractRead } from '@/common/types/model/contracts/contract-read';
import type { ContractDescription } from '@/common/types/model/contracts/description';
import { formOfEdgeType } from './common';
import { formDefOf } from './forms/registry';

function parses(text: string): boolean {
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

function isJson(text: string): boolean {
  if (text.length < LONG_EXAMPLE) {
    return parses(text);
  }

  const known = verdicts.get(text);

  if (known !== undefined) {
    return known;
  }

  const verdict = parses(text);

  if (verdicts.size >= KEPT_VERDICTS) {
    verdicts.delete(verdicts.keys().next().value as string);
  }

  verdicts.set(text, verdict);

  return verdict;
}

function nonBlankString(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v : null;
}

/** Derived, never stored. An unknown `edgeType` means the generic form. */
export function describeContract(read: ContractRead, edgeType: string): ContractDescription {
  if (!read.known) {
    // a contract that cannot be read is shown by its name, read-only; the form key tells what it was
    const raw =
      typeof read.raw === 'object' && read.raw !== null
        ? (read.raw as Record<string, unknown>)
        : {};

    return {
      title: nonBlankString(raw.title),
      signature: nonBlankString(raw.form) ?? '',
      outcomes: { ok: [], errors: [] },
      flow: null,
      flags: { incomplete: false, formMismatch: false, exampleNotJson: false, unknownForm: true },
      missing: [],
      warnings: [],
    };
  }

  const c = read.contract;
  const def = formDefOf(c);
  const signature = def.signature(c);
  const missing = def.missing(c);

  return {
    title: nonBlankString(c.title) ?? nonBlankString(signature),
    signature,
    outcomes: def.outcomes(c),
    flow: def.flow(c),
    flags: {
      incomplete: missing.length > 0,
      formMismatch: c.form !== formOfEdgeType(edgeType),
      exampleNotJson: def.examples(c).some((text) => !isJson(text)),
      unknownForm: false,
    },
    missing,
    warnings: def.warnings(c),
  };
}
