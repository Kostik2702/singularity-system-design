import { formOfEdgeType } from './common';
import type { ContractFlow, ContractWarning, MissingPart } from './forms/def';
import { formDefOf } from './forms/registry';
import type { ContractRead } from './read';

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
  missing: readonly MissingPart[];
  warnings: readonly ContractWarning[];
}

const parses = (text: string): boolean => {
  try {
    JSON.parse(text);

    return true;
  } catch {
    return false;
  }
};

// The row of the list is described again on every keystroke of the form, while a big example does not change
// with it: the verdict on a long text is kept by the text itself (a map compares strings by content), the
// oldest one leaves first. A short text is parsed again, which costs less than keeping it.
const LONG_EXAMPLE = 1024;
const KEPT_VERDICTS = 16;
const verdicts = new Map<string, boolean>();

const isJson = (text: string): boolean => {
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
};

const nonBlankString = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v : null;

/**
 * Pure: everything a row of the list needs, derived and never stored (FR-15, FR-16, FR-91, FR-95).
 * `edgeType` is the type of the edge the contract lives on; an unknown one means the generic form.
 */
export function describeContract(read: ContractRead, edgeType: string): ContractDescription {
  if (!read.known) {
    // FR-95: a contract that cannot be read is shown by its name, read-only; the form key tells what it was.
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
