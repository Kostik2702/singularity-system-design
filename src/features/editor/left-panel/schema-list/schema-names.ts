/** Case and outer spaces do not count, as in `nameKey` of `features/projects/same-names.ts`. */
function nameKey(name: string) {
  return name.trim().toLowerCase();
}

export function isNameTaken(name: string, names: readonly string[]): boolean {
  return names.some((other) => nameKey(other) === nameKey(name));
}

/** "Diagram N": N starts at the number of schemas + 1 and grows while the name is taken. */
export function suggestedName(
  names: readonly string[],
  nameNumbered: (number: number) => string,
): string {
  const taken = new Set(names.map(nameKey));
  let number = names.length + 1;

  while (taken.has(nameKey(nameNumbered(number)))) {
    number += 1;
  }

  return nameNumbered(number);
}
