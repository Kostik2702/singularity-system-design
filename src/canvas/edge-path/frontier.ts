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

  get isEmpty(): boolean {
    return this.size === 0;
  }

  private isCheaper(left: number, right: number): boolean {
    const { ahead, corners, off, late } = this;

    if (Math.abs(ahead[left]! - ahead[right]!) > EPSILON) {
      return ahead[left]! < ahead[right]!;
    }

    if (corners[left] !== corners[right]) {
      return corners[left]! < corners[right]!;
    }

    if (Math.abs(off[left]! - off[right]!) > EPSILON) {
      return off[left]! < off[right]!;
    }

    return late[left]! < late[right]! - EPSILON;
  }

  private grow(): void {
    const more = <Numbers extends Float64Array | Int32Array>(array: Numbers): Numbers => {
      const grown = new (array.constructor as new (length: number) => Numbers)(array.length * 2);

      grown.set(array);

      return grown;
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

      if (!this.isCheaper(id, heap[parent]!)) {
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
      const leftChild = 2 * i + 1;

      if (leftChild >= this.size) {
        break;
      }

      const rightChild = leftChild + 1;
      const least =
        rightChild < this.size && this.isCheaper(heap[rightChild]!, heap[leftChild]!)
          ? rightChild
          : leftChild;

      if (!this.isCheaper(heap[least]!, last)) {
        break;
      }

      heap[i] = heap[least]!;
      i = least;
    }

    heap[i] = last;

    return top;
  }
}
