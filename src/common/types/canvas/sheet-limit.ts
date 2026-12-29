import type { Point } from './point';

/** `from`: where the object was when the move began; `to`: where the pointer or the key asks it to go. */
export interface MovedObject {
  from: Point;
  to: Point;
}
