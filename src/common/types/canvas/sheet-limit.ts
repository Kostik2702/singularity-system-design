import type { Point } from './point';

/** One object of a move: where it was when the move began, and where the pointer or the key asks it to go. */
export interface MovedObject {
  from: Point;
  to: Point;
}
