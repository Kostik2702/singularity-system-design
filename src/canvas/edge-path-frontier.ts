const EPSILON = 1e-6;

/**
 * The ways the search has reached and not yet followed, the cheapest first. What a way costs: `ahead`
 * (its length and the least it still has to go: the A* estimate), then corners, then `off` (how far the
 * turns are from the lines the route would take on its own, `offX` and `offY`), then `late` (smaller the
 * farther along its heading each turn is made: of equal lines the one that goes on straight longer
 * wins; each turn adds a positive amount, so that the search stays exact). Kept in typed arrays: the
 * search pushes thousands of them.
 */
export class Frontier {
  private size = 0;
  private count = 0;
  private heap = new Int32Array(256);
  ahead = new Float64Array(256);
  length = new Float64Array(256);
  corners = new Float64Array(256);
  off = new Float64Array(256);
  late = new Float64Array(256);
  state = new Int32Array(256);
  /** The state the way came from, -1 at the start. */
  from = new Int32Array(256);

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

  push(
    ahead: number,
    length: number,
    corners: number,
    off: number,
    late: number,
    state: number,
    from: number,
  ): void {
    if (this.count === this.ahead.length) {
      this.grow();
    }

    if (this.size === this.heap.length) {
      const heap = new Int32Array(this.heap.length * 2);

      heap.set(this.heap);
      this.heap = heap;
    }

    const id = this.count++;

    this.ahead[id] = ahead;
    this.length[id] = length;
    this.corners[id] = corners;
    this.off[id] = off;
    this.late[id] = late;
    this.state[id] = state;
    this.from[id] = from;
    const heap = this.heap;
    let i = this.size++;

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

  /** The cheapest entry, taken out of the queue. */
  pop(): number {
    const heap = this.heap;
    const top = heap[0]!;
    const last = heap[--this.size]!;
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
