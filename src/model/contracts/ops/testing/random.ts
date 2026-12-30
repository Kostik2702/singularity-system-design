// Properties over generated documents: the generator is a seeded PRNG, so a failure repeats.

export type Random = () => number;

export function nextInteger(random: Random, limit: number) {
  return Math.floor(random() * limit);
}

export function pick<Item>(random: Random, xs: readonly Item[]): Item {
  return xs[nextInteger(random, xs.length)]!;
}

export function chance(random: Random, probability: number) {
  return random() < probability;
}
