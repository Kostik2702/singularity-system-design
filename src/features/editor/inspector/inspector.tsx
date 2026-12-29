import type { InspectorProps } from '../../../common/types/features/editor/inspector';
import { useTranslation } from '../../../i18n';
import { Button } from '../../../ui/components/button';
import { ContractsEntry } from './contracts-entry';
import { EdgePanel } from './edge-panel';
import { NodePanel } from './node-panel';
import { PanelIdContext } from './panel-parts';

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
