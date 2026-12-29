import type {
  ContractErrorEntry,
  ContractField,
  MessageDirection,
  ContractErrorRow,
} from '@/common/types/model/contracts/contract';
import type {
  ContractFlowArrow,
  ContractWarning,
  ContractFlowTag,
  ContractFlowTone,
  MissingContractPart,
} from '@/common/types/model/contracts/contract-form';
import { MESSAGE_DIRECTION } from '@/common/constants/model/message-direction';
import { CONTRACT_WARNING } from '@/common/constants/model/contract-warning';
import { partsWithSteps } from '@/model/contracts/part-step';

export function isBlank(s: string | undefined): boolean {
  return s === undefined || s.trim() === '';
}

/** Texts that are not blank, as written (a free-text example keeps its whitespace, FR-29). */
export function nonBlank(values: readonly (string | undefined)[]): string[] {
  return values.filter((v): v is string => v !== undefined && v.trim() !== '');
}

/**
 * A row of an error list is shown by the detail and the export when the key of its form (`status` in gRPC, `code`
 * elsewhere) or the description is filled; the other key is not read (FR-95).
 */
export function isFilledError(e: ContractErrorRow, key: 'code' | 'status'): boolean {
  return !isBlank(e[key]) || !isBlank(e.description);
}

export function repeatedValues<Value>(values: readonly Value[]): ReadonlySet<Value> {
  const seen = new Set<Value>();
  const repeated = new Set<Value>();

  for (const value of values) {
    if (seen.has(value)) {
      repeated.add(value);
    } else {
      seen.add(value);
    }
  }

  return repeated;
}

/** Keys of the required parts that are blank. */
export function missingOf(
  parts: readonly [MissingContractPart, string | undefined][],
): MissingContractPart[] {
  return parts.filter(([, value]) => isBlank(value)).map(([key]) => key);
}

/** Non-blank names of a field block, as written. */
export function fieldNames(block: readonly ContractField[] | undefined): string[] {
  return nonBlank((block ?? []).map((f) => f.name.trim()));
}

/**
 * Order of codes: numbers (by value) first, then the rest by code units. The sort is stable,
 * so equal codes stay in the order they were added.
 */
export function compareCodes(a: string, b: string): number {
  const na = /^\d+/.exec(a);
  const nb = /^\d+/.exec(b);

  if (na && nb) {
    const diff = Number(na[0]) - Number(nb[0]);

    if (diff !== 0) {
      return diff;
    }
  } else if (na) {
    return -1;
  } else if (nb) {
    return 1;
  }

  if (a < b) {
    return -1;
  }

  return a > b ? 1 : 0;
}

/** The first non-blank name of a field block: the one success tag of a row (the full list is for the detail). */
export function firstFieldName(block: readonly ContractField[] | undefined): string[] {
  return fieldNames(block).slice(0, 1);
}

/** Codes of an error list, blank ones left out, ascending. */
export function errorCodes(items: readonly ContractErrorEntry[] | undefined): string[] {
  return nonBlank((items ?? []).map((e) => e.code?.trim())).sort(compareCodes);
}

export function tag(text: string, tone: ContractFlowTone): ContractFlowTag {
  return { text, tone };
}

/**
 * One arrow per direction, the direction of the request first; the stream mark is kept if any part has it.
 * An arrow with neither tags nor a stream mark is dropped; a stream arrow stays without tags (FR-52).
 */
export function mergeArrows(
  parts: readonly ContractFlowArrow[],
  requestDir: MessageDirection = MESSAGE_DIRECTION.forward,
): ContractFlowArrow[] {
  const out: ContractFlowArrow[] = [];
  const dirs: MessageDirection[] =
    requestDir === MESSAGE_DIRECTION.forward
      ? [MESSAGE_DIRECTION.forward, MESSAGE_DIRECTION.backward]
      : [MESSAGE_DIRECTION.backward, MESSAGE_DIRECTION.forward];

  for (const dir of dirs) {
    const same = parts.filter((p) => p.dir === dir);
    const tags = same.flatMap((p) => p.tags);
    const stream = same.some((p) => p.stream);

    if (tags.length > 0 || stream) {
      out.push({ dir, stream, tags });
    }
  }

  return out;
}

/**
 * FR-39: two fields of one block with the same name (trimmed, case-sensitive) get "name repeats" on both
 * rows; a field with an empty name gets "field without a name".
 */
export function fieldWarnings(
  block: readonly ContractField[] | undefined,
  base: ContractWarning['path'],
): ContractWarning[] {
  if (!block) {
    return [];
  }

  const repeated = repeatedValues(nonBlank(block.map((field) => field.name.trim())));
  const out: ContractWarning[] = [];

  for (const { part: field, step } of partsWithSteps(block)) {
    const name = field.name.trim();
    const path = [...base, step, 'name'];

    if (name === '') {
      out.push({ code: CONTRACT_WARNING.fieldNoName, path });
    } else if (repeated.has(name)) {
      out.push({ code: CONTRACT_WARNING.duplicateField, path, params: { name } });
    }
  }

  return out;
}

/** The same for several blocks: `[[path, block], …]`. */
export function blocksWarnings(
  blocks: readonly (readonly [ContractWarning['path'], readonly ContractField[] | undefined])[],
): ContractWarning[] {
  return blocks.flatMap(([path, block]) => fieldWarnings(block, path));
}
