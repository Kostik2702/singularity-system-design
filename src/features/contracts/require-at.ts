/** The item of a place that exists by construction: the lane of an arrow, the key made for a part. */
export function requireAt<Item>(items: readonly Item[], index: number): Item {
  const item = items[index];

  if (item === undefined) {
    throw new Error(`no item at place ${index} of ${items.length}`);
  }

  return item;
}
