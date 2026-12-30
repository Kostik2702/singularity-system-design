import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { EditorNotice } from '@/common/types/features/editor/screen/screen-notices';

/** One confirmed removal of a schema, as the list showed the project when it began. */
export interface SchemaRemoval {
  id: string;
  before: readonly ProjectSchemaEntry[];
  /** The place of the schema in `before`; -1 when the list did not show it. */
  index: number;
  /** What to say about a file of the schema that was left. */
  kept: EditorNotice | null;
}

export interface NeighbourSearch {
  /** The ids to try, the nearest first. */
  order: Set<string>;
  /** The ids that the project listed when the search began. */
  left: Set<string>;
}
