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

export function isBlank(content: string | undefined): boolean {
  return content === undefined || content.trim() === '';
}

/** The texts stay as written: a free-text example keeps its whitespace. */
export function nonBlank(values: readonly (string | undefined)[]): string[] {
  return values.filter((value): value is string => value !== undefined && value.trim() !== '');
}

/** The key of the form is `status` in gRPC and `code` elsewhere; the other one is not read. */
export function isFilledError(row: ContractErrorRow, key: 'code' | 'status'): boolean {
  return !isBlank(row[key]) || !isBlank(row.description);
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

export function missingOf(
  parts: readonly [MissingContractPart, string | undefined][],
): MissingContractPart[] {
  return parts.filter(([, value]) => isBlank(value)).map(([key]) => key);
}

export function fieldNames(block: readonly ContractField[] | undefined): string[] {
  return nonBlank((block ?? []).map((field) => field.name.trim()));
}

/** The sort is stable, so equal codes stay in the order they were added. */
export function compareCodes(left: string, right: string): number {
  const na = /^\d+/.exec(left);
  const nb = /^\d+/.exec(right);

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

  if (left < right) {
    return -1;
  }

  return left > right ? 1 : 0;
}

/** A row has one success tag; the full list is for the detail. */
export function firstFieldName(block: readonly ContractField[] | undefined): string[] {
  return fieldNames(block).slice(0, 1);
}

export function errorCodes(items: readonly ContractErrorEntry[] | undefined): string[] {
  return nonBlank((items ?? []).map((error) => error.code?.trim())).sort(compareCodes);
}

export function tag(text: string, tone: ContractFlowTone): ContractFlowTag {
  return { text, tone };
}

/** The direction of the request comes first. A stream arrow stays even without tags. */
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
    const same = parts.filter((arrow) => arrow.dir === dir);
    const tags = same.flatMap((arrow) => arrow.tags);
    const isStream = same.some((arrow) => arrow.isStream);

    if (tags.length > 0 || isStream) {
      out.push({ dir, isStream, tags });
    }
  }

  return out;
}

/** Names are compared trimmed and case-sensitive. */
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

/** Each block is `[path, block]`. */
export function blocksWarnings(
  blocks: readonly (readonly [ContractWarning['path'], readonly ContractField[] | undefined])[],
): ContractWarning[] {
  return blocks.flatMap(([path, block]) => fieldWarnings(block, path));
}
