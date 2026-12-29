/** Bend drags going on now: their moves are in the store already, but the edit is not finished. */
let drags = 0;
const listeners = new Set<() => void>();

export function bendDragged(): boolean {
  return drags > 0;
}

export function holdBendDrag(on: boolean): void {
  drags += on ? 1 : -1;

  for (const listener of listeners) {
    listener();
  }
}

export function subscribeBendDrag(listener: () => void): () => void {
  listeners.add(listener);

  return () => listeners.delete(listener);
}
