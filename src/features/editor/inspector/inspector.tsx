import { useTranslation } from '../../../i18n';
import type { EditorSelection } from '../../../common/types/editor/editor-selection';
import type { ContractSelection } from '../../../model';
import type { EdgePatch, NodePatch } from '../../../model/ops';
import { Button } from '../../../ui/components/button';
import { ContractsEntry, type EntryBlocked } from './contracts-entry';
import { EdgePanel } from './edge-panel';
import type { InspectorEntry, InspectorSchema } from './inspector-view';
import { NodePanel } from './node-panel';
import { PanelIdContext } from './panel-parts';

export interface InspectorProps {
  /** Только узлы и связи: панель не читает раскладку, и ей достаточно среза схемы. */
  schema: InspectorSchema;
  selection: EditorSelection;
  /** Патч содержит только изменённые поля; `props` приходит целиком (старые значения плюс правка). */
  onUpdateNode(id: string, patch: NodePatch): void;
  onUpdateEdge(id: string, patch: EdgePatch): void;
  /** Удаляет всё выделение: один узел, одну связь или несколько элементов. */
  onDelete(selection: EditorSelection): void;
  onSelect(selection: EditorSelection): void;
  /** Возвращает связь к автомаршруту (один шаг истории); кнопка есть только у связи с изломами. */
  onResetBends?(id: string): void;
  /**
   * Разворачивает связь (один шаг истории). Возвращает промис, пока читаются контракты; без обработчика кнопки нет.
   */
  onReverseEdge?(id: string): Promise<void> | undefined;
  /** A reversal waits for the contracts: the button of every edge is busy meanwhile. */
  reversePending?: boolean;
  /** Whether and how the selection opens the contracts view; without it (or without `onOpenContracts`) the panel has no contracts entry. */
  entry?: InspectorEntry;
  /** The contracts of the open schema are blocked in this session: "!" on the entry. */
  contractsBlocked?: EntryBlocked;
  onOpenContracts?(selection: ContractSelection): void;
}

const panelClass = 'flex min-w-75 flex-1 flex-col gap-3.5 border-l border-border bg-panel p-3';

export function Inspector({
  schema,
  selection,
  onUpdateNode,
  onUpdateEdge,
  onDelete,
  onSelect,
  onResetBends,
  onReverseEdge,
  reversePending,
  entry,
  contractsBlocked,
  onOpenContracts,
}: InspectorProps) {
  const { t } = useTranslation();
  const nodeCount = selection.nodes.length;
  const edgeCount = selection.edges.length;
  const count = nodeCount + edgeCount;
  const nodes = t('count.nodes', { count: nodeCount });
  const edges = t('count.edges', { count: edgeCount });
  const node = count === 1 ? schema.nodes.find((n) => n.id === selection.nodes[0]) : undefined;
  const edge = count === 1 ? schema.edges.find((e) => e.id === selection.edges[0]) : undefined;

  if (node) {
    return (
      <aside
        aria-label={t('editor.inspector.label')}
        className={panelClass}
        data-testid="inspector"
        data-mode="node"
      >
        {/* key: черновик поля не переходит на другой узел */}
        <PanelIdContext value={node.id}>
          <NodePanel
            key={node.id}
            schema={schema}
            node={node}
            onUpdateNode={onUpdateNode}
            onDelete={onDelete}
            onSelect={onSelect}
          />
        </PanelIdContext>
      </aside>
    );
  }

  if (edge) {
    return (
      <aside
        aria-label={t('editor.inspector.label')}
        className={panelClass}
        data-testid="inspector"
        data-mode="edge"
      >
        <PanelIdContext value={edge.id}>
          <EdgePanel
            key={edge.id}
            schema={schema}
            edge={edge}
            onUpdateEdge={onUpdateEdge}
            onDelete={onDelete}
            onSelect={onSelect}
            onResetBends={onResetBends}
            onReverseEdge={onReverseEdge}
            reversePending={reversePending}
            entry={entry}
            blocked={contractsBlocked}
            onOpenContracts={onOpenContracts}
          />
        </PanelIdContext>
      </aside>
    );
  }

  if (count > 1) {
    return (
      <aside
        aria-label={t('editor.inspector.label')}
        className={panelClass}
        data-testid="inspector"
        data-mode="multiple"
      >
        <p data-testid="inspector-count" className="text-title text-text">
          {t(
            nodeCount > 0 && edgeCount > 0
              ? 'editor.inspector.selectedBreakdown'
              : 'editor.inspector.selectedOnly',
            {
              nodes: nodes,
              edges: edges,
              items: nodeCount > 0 ? nodes : edges,
            },
          )}
        </p>
        {entry !== undefined && onOpenContracts !== undefined ? (
          <ContractsEntry entry={entry} blocked={contractsBlocked} onOpen={onOpenContracts} />
        ) : null}
        <div className="flex-1" />
        <div className="flex justify-end border-t border-border pt-3">
          <Button
            variant="danger"
            data-testid="inspector-delete"
            onClick={() => onDelete(selection)}
          >
            {t('editor.inspector.deleteSelected')}
          </Button>
        </div>
      </aside>
    );
  }

  return (
    <aside
      aria-label={t('editor.inspector.label')}
      className={panelClass}
      data-testid="inspector"
      data-mode="empty"
    >
      <h2 className="text-title text-text">{t('editor.inspector.nothingSelected')}</h2>
      <p className="text-caption text-faint">{t('editor.inspector.selectHint')}</p>
    </aside>
  );
}
