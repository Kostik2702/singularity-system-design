import type {
  ContractPartAddress,
  ContractPartStep,
  IdentifiedPart,
  PartWithStep,
} from '@/common/types/model/contracts/contract-path';

export function partAddresses(ids: readonly string[]): ContractPartAddress[] {
  const seen = new Set<string>();

  return ids.map((id, place) => addressOf(seen, id, place));
}

function addressOf(seen: Set<string>, id: string, place: number): ContractPartAddress {
  if (seen.has(id)) {
    return place;
  }

  seen.add(id);

  return id;
}

export function partStep(address: ContractPartAddress): number | ContractPartStep {
  return typeof address === 'number' ? address : { id: address };
}

export function partsWithSteps<Part extends IdentifiedPart>(
  parts: readonly Part[],
): PartWithStep<Part>[] {
  const seen = new Set<string>();

  return parts.map((part, place) => ({ part, step: partStep(addressOf(seen, part.id, place)) }));
}

/**
 * The number of the repeat goes first, so no id can look like the key of a repeat. No serialization: the rows
 * are keyed again on each key press.
 */
export function partKeys(ids: readonly string[]): string[] {
  const seen = new Map<string, number>();

  return ids.map((id) => {
    const repeat = seen.get(id) ?? 0;

    seen.set(id, repeat + 1);

    return `${repeat}:${id}`;
  });
}
