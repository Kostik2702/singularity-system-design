import type { ProjectSchemaEntry } from '../model/schema/project-file';

export interface LocatedSchema {
  path: string;
  index: number;
  entry: ProjectSchemaEntry;
}
