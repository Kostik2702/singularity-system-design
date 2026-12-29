// How a command, a path of a field and a path of a warning name an item of a list of parts (fields, responses,
// errors, replies). The app writes unique ids, but a file edited by hand or merged may repeat one: the first
// part with an id is named by the id, the second and later ones by their place in the list. The form fields and
// the warnings build the address with the same function, so a warning is found under its own field.

/** The id of a part, or its place in the list when an earlier part has the same id. */
export type PartAddress = string | number;

/** The address of every part, by the ids of the list in its order. */
export function partAddresses(ids: readonly string[]): PartAddress[] {
  const seen = new Set<string>();

  return ids.map((id, place) => {
    if (seen.has(id)) {
      return place;
    }

    seen.add(id);

    return id;
  });
}

/** The step of a path that leads to the part at an address. */
export const partStep = (address: PartAddress): number | { id: string } =>
  typeof address === 'number' ? address : { id: address };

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
