import type { Position as ModelPosition } from '@/common/types/model/schema/schema';

/**
 * A point of the sheet: the model's `Position` (React Flow's `Position`, the side of a node, is another
 * type). Its own module, so that the line of an edge (`edge-path.ts`) and the geometry of the sheet that
 * draws it (`geometry.ts`) can both use it without importing each other.
 */
export type Point = ModelPosition;
