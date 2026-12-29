import type {
  ContractPartAddress,
  ContractPartStep,
  IdentifiedPart,
  PartWithStep,
} from '@/common/types/model/contracts/contract-path';

/** The address of every part, by the ids of the list in its order. */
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

/** The step of a path that leads to the part at an address. */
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
 * A key of a row on screen for every part: the number of the repeat and the id, so a moved row keeps its key. The
 * number goes first and ends at the first colon: no id can look like the key of a repeat. No serialization here:
 * the rows of every block are keyed again on each key press (NFR-06).
 */
export function partKeys(ids: readonly string[]): string[] {
  const seen = new Map<string, number>();

  return ids.map((id) => {
    const repeat = seen.get(id) ?? 0;

    seen.set(id, repeat + 1);

    return `${repeat}:${id}`;
  });
}
