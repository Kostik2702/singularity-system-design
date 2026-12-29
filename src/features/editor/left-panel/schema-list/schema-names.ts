/** Как `nameKey` в features/projects/same-names.ts: регистр и краевые пробелы не считаются. */
function nameKey(name: string) {
  return name.trim().toLowerCase();
}

export function isNameTaken(name: string, names: readonly string[]): boolean {
  return names.some((other) => nameKey(other) === nameKey(name));
}

/** «Схема N»: N — число схем + 1, растёт, пока такое имя занято. */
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
