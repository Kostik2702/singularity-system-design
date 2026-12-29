import type { StorageAdapter } from './adapter';
import type { Project } from './project';

/** What the place of a write of C is asked for. */
export interface PlaceQuery {
  readonly adapter: StorageAdapter;
  readonly project: Project;
  readonly schemaId: string;
  /** A schema without its file, whose contracts lie at the path, is answered `unrecorded` (G-26). */
  readonly besideOwn: boolean;
}
