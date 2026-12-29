/** Whether two lists hold the very same items in the same order. */
export function hasSameItems<Item>(first: readonly Item[], second: readonly Item[]): boolean {
  return first.length === second.length && first.every((item, i) => item === second[i]);
}
