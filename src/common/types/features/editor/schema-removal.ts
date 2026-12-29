import type { ProjectSchemaEntry } from '../../model/schema/project-file';
import type { EditorNotice } from './screen-notices';

/** One confirmed removal of a schema, as the list showed the project when it began. */
export interface SchemaRemoval {
  id: string;
  before: readonly ProjectSchemaEntry[];
  /** The place of the schema in `before`; -1 when the list did not show it. */
  index: number;
  deleted: ProjectSchemaEntry | undefined;
  /** What is to be said about a file of the schema that was left. */
  kept: EditorNotice | null;
}

/** Where a neighbour of a deleted schema is looked for. */
export interface NeighbourSearch {
  /** The ids to try, the nearest first. */
  order: Set<string>;
  /** The ids that the project listed when the search began. */
  left: Set<string>;
}
