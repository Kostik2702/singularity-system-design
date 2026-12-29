import type { ProjectSchemaEntry } from '../../model/schema/project-file';

export interface SchemaRowProps {
  schema: ProjectSchemaEntry;
  isActive: boolean;
  isHidden: boolean;
  onSelect(id: string): void;
  onRename(): void;
  onDelete(): void;
  /** The row goes away with the focus in it. */
  onGone(element: HTMLElement): void;
}
