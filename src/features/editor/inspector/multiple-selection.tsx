import type { MultipleSelectionProps } from '../../../common/types/features/editor/multiple-selection';
import { useTranslation } from '../../../i18n';
import { Button } from '../../../ui/components/button';
import { ContractsSlot } from './contracts-slot';

export function MultipleSelection({
  selection,
  entry,
  contractsBlocked,
  onOpenContracts,
  onDelete,
}: MultipleSelectionProps) {
  const { t } = useTranslation();
  const nodeCount = selection.nodes.length;
  const edgeCount = selection.edges.length;
  const nodes = t('count.nodes', { count: nodeCount });
  const edges = t('count.edges', { count: edgeCount });
  const hasNodes = nodeCount > 0;
  const summaryKey =
    hasNodes && edgeCount > 0
      ? 'editor.inspector.selectedBreakdown'
      : 'editor.inspector.selectedOnly';

  return (
    <>
      <p data-testid="inspector-count" className="text-title text-text">
        {t(summaryKey, { nodes, edges, items: hasNodes ? nodes : edges })}
      </p>
      <ContractsSlot entry={entry} blocked={contractsBlocked} onOpen={onOpenContracts} />
      <div className="flex-1" />
      <div className="flex justify-end border-t border-border pt-3">
        <Button variant="danger" data-testid="inspector-delete" onClick={() => onDelete(selection)}>
          {t('editor.inspector.deleteSelected')}
        </Button>
      </div>
    </>
  );
}
