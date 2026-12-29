import type { StatusBarContent } from '@/common/types/features/editor/status-bar';
import { useTranslation } from '@/i18n';

export function BarCounts(props: StatusBarContent) {
  const { t } = useTranslation();

  if (props.summary !== undefined) {
    return <span data-testid="contracts-count">{props.summary}</span>;
  }

  return (
    <>
      <span data-testid="node-count">{t('count.nodes', { count: props.nodeCount })}</span>
      <span data-testid="edge-count">{t('count.edges', { count: props.edgeCount })}</span>
      <span data-testid="box-select-hint">{t('editor.status.boxSelectHint')}</span>
    </>
  );
}
