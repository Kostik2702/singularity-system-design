import type { SchemaOwner } from './contracts-sweep';
import type { ProjectFailure, ProjectResult } from './project';
import type { SchemaInStorage } from './project-place';

/** What the place of a write of C is asked for. */
export interface PlaceQuery extends SchemaInStorage {
  /** A schema without its file, whose contracts lie at the path, is answered `unrecorded` (G-26). */
  readonly besideOwn: boolean;
}

/** A refused path of a schema that is gone, and what its file said. */
export interface RefusedPlace {
  refusal: ProjectFailure;
  owner: ProjectResult<SchemaOwner> | undefined;
}

/** What the last question of a place is asked with. */
export interface SheetQuestion {
  /** `project.json` has no entry of the schema. */
  isGone: boolean;
  /** What the schema file said, when it was asked already, so that it is read once. */
  read?: ProjectResult<SchemaOwner>;
}
