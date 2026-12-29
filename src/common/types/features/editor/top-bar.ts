import type { TrailItem } from '@/common/types/features/contracts/contracts-screen';

/** What exists only with an open schema: its name and the buttons that act on it. */
export interface TopBarSchemaProps {
  schemaName: string;
  canUndo: boolean;
  canRedo: boolean;
  /** Said when the button is off only because the next step is not for this view (FR-84): the tooltip says why. */
  undoHint?: string;
  redoHint?: string;
  /** A reversal waits for the contracts: the buttons are dimmed and do nothing (FR-138). */
  historyHeld?: boolean;
  /** The contracts view: the path goes on after the schema, and the schema is a link back (FR-05, FR-06). */
  trail?: readonly TrailItem[];
  onUndo(): void;
  onRedo(): void;
  onSave(): void;
  onExport(): void;
}

export type TopBarSchemaAbsent = { [K in keyof TopBarSchemaProps]?: undefined };

export type TopBarProps = TopBarProjectProps & (TopBarSchemaProps | TopBarSchemaAbsent);

export interface TopBarProjectProps {
  /** Пустая строка, пока имя проекта неизвестно (проект читается или не прочитался). */
  projectName: string;
  onOpenSettings(): void;
  /** Название проекта ведёт к списку проектов. */
  onBack(): void;
}

export interface ScreenHeadingNames {
  projectName: string;
  schemaName: string | undefined;
  trail: readonly TrailItem[];
}

export interface TrailCrumbProps {
  item: TrailItem;
  /** The last part of the path: where the user is. */
  isCurrent: boolean;
}

export interface HistoryButtonState {
  canStep: boolean;
  hint: string | undefined;
  isHeld: boolean | undefined;
  onStep(): void;
}
