import type { SchemaOwner } from './contracts-sweep';
import type { ProjectFailure, ProjectResult } from './project';
import type { SchemaInStorage } from './project-place';

export interface PlaceQuery extends SchemaInStorage {
  /** A schema without its file, whose contracts lie at the path, is answered `isUnrecorded`. */
  readonly isBesideOwn: boolean;
}

/** A refused path of a schema that is gone, and what its file said. */
export interface RefusedPlace {
  refusal: ProjectFailure;
  owner: ProjectResult<SchemaOwner> | undefined;
}

export interface SheetQuestion {
  /** `project.json` has no entry of the schema. */
  isGone: boolean;
  /** What the schema file said, when it was asked already, so that it is read once. */
  read?: ProjectResult<SchemaOwner>;
}
