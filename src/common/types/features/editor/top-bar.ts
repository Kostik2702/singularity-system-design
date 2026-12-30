import type { TrailItem } from '@/common/types/features/contracts/contracts-screen';

/** What exists only with an open schema: its name and the buttons that act on it. */
export interface TopBarSchemaProps {
  schemaName: string;
  canUndo: boolean;
  canRedo: boolean;
  /** Why the button is off when only this view cannot take the next step; shown in the tooltip. */
  undoHint?: string;
  redoHint?: string;
  /** A reversal waits for the contracts: the buttons are dimmed and do nothing. */
  isHistoryHeld?: boolean;
  /** The contracts view: the path goes on after the schema, which becomes a link back. */
  trail?: readonly TrailItem[];
  onUndo(): void;
  onRedo(): void;
  onSave(): void;
  onExport(): void;
}

export type TopBarSchemaAbsent = { [Key in keyof TopBarSchemaProps]?: undefined };

export type TopBarProps = TopBarProjectProps & (TopBarSchemaProps | TopBarSchemaAbsent);

export interface TopBarProjectProps {
  /** Empty while unknown: the project is being read or failed to read. */
  projectName: string;
  onOpenSettings(): void;
  /** The project name leads to the project list. */
  onBack(): void;
}

export interface ScreenHeadingNames {
  projectName: string;
  schemaName: string | undefined;
  trail: readonly TrailItem[];
}

export interface TrailCrumbProps {
  item: TrailItem;
  isCurrent: boolean;
}

export interface HistoryButtonState {
  canStep: boolean;
  hint: string | undefined;
  isHeld: boolean | undefined;
  onStep(): void;
}
