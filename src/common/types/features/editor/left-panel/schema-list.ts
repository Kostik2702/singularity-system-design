import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';

export interface SchemaListProps {
  schemas: readonly ProjectSchemaEntry[];
  activeId: string | null;
  onSelect(id: string): void;
  /**
   * The name is trimmed and not empty. `false`, also from a promise: not created, and the field
   * stays open with the typed text.
   */
  onCreate(name: string): Promise<boolean> | boolean;
  /** `false`: not renamed, the field stays open. */
  onRename(id: string, name: string): Promise<boolean> | boolean;
  /** Called only after confirmation. `false`: not deleted. */
  onDelete(id: string): Promise<boolean> | boolean;
  /** Taken while a name field or the delete question is open; the returned function lets go. */
  holdFirst?: () => () => void;
  /**
   * Taken while something here would be lost with the open schema, the field of a new one excepted.
   * `newer`: something else was chosen; `isClosing`: the window is being closed.
   */
  holdOpen?: (newer: (isClosing?: true) => void) => () => void;
}

/** A row held by an open name field or delete question, with its place at the opening. */
export interface HeldSchemaRow {
  entry: ProjectSchemaEntry;
  at: number;
}

export interface SchemaNameEditorProps {
  /** The schema whose row the field stands instead of; none for a new one. */
  renamedId?: string;
  initial: string;
  /** Losing the focus with this name saves nothing: a rename with no edit. */
  unchanged?: string;
  /** A match only warns and does not block the save. */
  otherNames: readonly string[];
  /** `false`: it failed and the field stays; on success the caller closes it. */
  onSubmit(name: string): Promise<boolean>;
  onCancel(): void;
  /** The field lost the focus to a press and leaves at its release. */
  onLeaving?(): void;
}
