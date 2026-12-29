import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';

export interface SchemaListProps {
  schemas: readonly ProjectSchemaEntry[];
  activeId: string | null;
  onSelect(id: string): void;
  /**
   * Название уже обрезано по краям и не пустое. `false` (в том числе из промиса) — схема не создана:
   * поле остаётся открытым с введённым текстом.
   */
  onCreate(name: string): Promise<boolean> | boolean;
  /** `false` — не переименована: поле остаётся открытым. */
  onRename(id: string, name: string): Promise<boolean> | boolean;
  /** Вызывается только после подтверждения в окне. `false` — не удалена. */
  onDelete(id: string): Promise<boolean> | boolean;
  /** Taken while a name field or the delete question is open; the returned function lets go. */
  holdFirst?: () => () => void;
  /**
   * Taken while something here would be lost with the open schema: all but the field of a new one (SSD-905).
   * `newer`: something else was chosen since; `closing`: the window is being closed.
   */
  holdOpen?: (newer: (closing?: true) => void) => () => void;
}

/** Строка, которую держит открытое поле названия или вопрос об удалении, и её место при открытии. */
export interface HeldSchemaRow {
  entry: ProjectSchemaEntry;
  at: number;
}

export interface SchemaNameEditorProps {
  initial: string;
  /** Потеря фокуса с этим названием ничего не сохраняет (переименование без правки). */
  unchanged?: string;
  /** Названия остальных схем: совпадение показывается предупреждением, сохранение не блокируется. */
  otherNames: readonly string[];
  /** `false` — не вышло: поле остаётся. При успехе его закрывает вызывающий. */
  onSubmit(name: string): Promise<boolean>;
  onCancel(): void;
  /** The field lost the focus to a press and leaves at its release. */
  onLeaving?(): void;
}
