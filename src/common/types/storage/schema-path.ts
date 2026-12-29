import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';

export interface LocatedSchema {
  path: string;
  index: number;
  entry: ProjectSchemaEntry;
}
