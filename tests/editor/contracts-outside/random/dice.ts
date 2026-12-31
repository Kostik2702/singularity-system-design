/** Repeatable chances: the same seed gives the same run (mulberry32). */
export class Dice {
  constructor(private state: number) {}

  /** From 0 to 1. */
  roll(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);

    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  }
  pick<Value>(list: readonly Value[]): Value {
    const value = list[Math.floor(this.roll() * list.length)];

    if (value === undefined) {
      throw new Error('nothing to pick from');
    }

    return value;
  }
}
