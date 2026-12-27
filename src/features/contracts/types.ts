import type { ReactNode } from 'react';
import type { EditorStore } from '../../editor';
import type { ContractSelection } from '../../model';
import type { ProjectError } from '../../storage/projects';

/** Звено пути в верхней панели после проекта: текст или кнопка (`onActivate`). */
export interface TrailItem {
  label: string;
  mono?: boolean;
  onActivate?: () => void;
}

export interface ContractsFrameParts {
  trail: readonly TrailItem[];
  /** Уровень вида: от него зависит, куда ведёт Esc (подсказка в строке состояния); из длины `trail` не выводится. */
  level: 'list' | 'detail';
  content: ReactNode;
  /** Объявления диктору (FR-122): рамка кладёт узел в область `role="status"` строки состояния. */
  status?: ReactNode;
}

export interface ContractsScreenProps {
  store: EditorStore;
  selection: ContractSelection;
  /** FR-79: переход на другую выборку (связь цепочки). */
  onSelectionChange(next: ContractSelection): void;
  /** FR-06: «К схеме» и Esc со списка. */
  onExit(): void;
  /** Действия панели блокировки (4.5); фича контрактов не импортирует features/editor. */
  onRetry(): void;
  /**
   * `null` - не вышло; `copy` - путь копии файла или `null`, если копировать было нечего (CT-14).
   * `refused` получает причину отказа до `null`, кроме неудачной записи (SSD-835).
   */
  onStartOver(refused?: (error: ProjectError) => void): Promise<{ copy: string | null } | null>;
  /**
   * Имя схемы по записи проекта: им названы открытая схема и владелец файла в блокировках `foreign` и `conflict`.
   * Нет записи: у открытой берётся название из документа, у владельца показывается id.
   */
  schemaNameOf?(id: string): string | undefined;
  renderFrame(parts: ContractsFrameParts): ReactNode;
}
