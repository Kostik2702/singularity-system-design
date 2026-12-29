const EPSILON = 1e-6;

const INITIAL_CAPACITY = 256;

/**
 * The ways reached and not yet followed, cheapest first: length plus the rest to go, then corners, `off`,
 * `late`. Typed arrays, as a search pushes thousands of them. See docs/code/canvas-lines.md.
 */
export class Frontier {
  private size = 0;
  private count = 0;
  private heap = new Int32Array(INITIAL_CAPACITY);
  ahead = new Float64Array(INITIAL_CAPACITY);
  length = new Float64Array(INITIAL_CAPACITY);
  corners = new Float64Array(INITIAL_CAPACITY);
  off = new Float64Array(INITIAL_CAPACITY);
  late = new Float64Array(INITIAL_CAPACITY);
  state = new Int32Array(INITIAL_CAPACITY);
  /** The state the way came from, -1 at the start. */
  from = new Int32Array(INITIAL_CAPACITY);

  get empty(): boolean {
    return this.size === 0;
  }

  private cheaper(a: number, b: number): boolean {
    const { ahead, corners, off, late } = this;

    if (Math.abs(ahead[a]! - ahead[b]!) > EPSILON) {
      return ahead[a]! < ahead[b]!;
    }

    if (corners[a] !== corners[b]) {
      return corners[a]! < corners[b]!;
    }

    if (Math.abs(off[a]! - off[b]!) > EPSILON) {
      return off[a]! < off[b]!;
    }

    return late[a]! < late[b]! - EPSILON;
  }

  private grow(): void {
    const more = <T extends Float64Array | Int32Array>(a: T): T => {
      const b = new (a.constructor as new (n: number) => T)(a.length * 2);

      b.set(a);

      return b;
    };

    this.ahead = more(this.ahead);
    this.length = more(this.length);
    this.corners = more(this.corners);
    this.off = more(this.off);
    this.late = more(this.late);
    this.state = more(this.state);
    this.from = more(this.from);
  }

  /** The number of a new entry; its costs are 0 until written. */
  add(state: number, from: number): number {
    if (this.count === this.ahead.length) {
      this.grow();
    }

    const id = this.count;

    this.count++;
    this.state[id] = state;
    this.from[id] = from;

    return id;
  }

  /** The costs of the entry have to be written by now. */
  push(id: number): void {
    if (this.size === this.heap.length) {
      const heap = new Int32Array(this.heap.length * 2);

      heap.set(this.heap);
      this.heap = heap;
    }

    const heap = this.heap;
    let i = this.size;

    this.size++;

    while (i > 0) {
      const parent = (i - 1) >> 1;

      if (!this.cheaper(id, heap[parent]!)) {
        break;
      }

      heap[i] = heap[parent]!;
      i = parent;
    }

    heap[i] = id;
  }

  pop(): number {
    const heap = this.heap;
    const top = heap[0]!;

    this.size--;
    const last = heap[this.size]!;
    let i = 0;

    for (;;) {
      const l = 2 * i + 1;

      if (l >= this.size) {
        break;
      }

      const r = l + 1;
      const least = r < this.size && this.cheaper(heap[r]!, heap[l]!) ? r : l;

      if (!this.cheaper(heap[least]!, last)) {
        break;
      }

      heap[i] = heap[least]!;
      i = least;
    }

    heap[i] = last;

    return top;
  }
}
