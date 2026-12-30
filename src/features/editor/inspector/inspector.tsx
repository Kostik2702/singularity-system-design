import { INSPECTOR_MODE } from '@/common/constants/features/editor/inspector-mode';
import type { InspectorProps } from '@/common/types/features/editor/inspector/inspector';
import { useTranslation } from '@/i18n';
import { EdgePanel } from './edge-panel';
import { InspectorAside } from './inspector-aside';
import { MultipleSelection } from './multiple-selection';
import { NodePanel } from './node-panel';
import { PanelIdContext } from './panel-parts';

export function Inspector({
  schema,
  selection,
  onUpdateNode,
  onUpdateEdge,
  onDelete,
  onSelect,
  onResetBends,
  onReverseEdge,
  isReversePending,
  entry,
  contractsBlocked,
  onOpenContracts,
}: InspectorProps) {
  const { t } = useTranslation();
  const count = selection.nodes.length + selection.edges.length;
  const isSingle = count === 1;
  const node = isSingle ? schema.nodes.find((found) => found.id === selection.nodes[0]) : undefined;
  const edge = isSingle ? schema.edges.find((found) => found.id === selection.edges[0]) : undefined;

  if (node) {
    return (
      <InspectorAside mode={INSPECTOR_MODE.node}>
        {/* `key`: the draft of a field does not pass to another node */}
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
      </InspectorAside>
    );
  }

  if (edge) {
    return (
      <InspectorAside mode={INSPECTOR_MODE.edge}>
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
            isReversePending={isReversePending}
            entry={entry}
            blocked={contractsBlocked}
            onOpenContracts={onOpenContracts}
          />
        </PanelIdContext>
      </InspectorAside>
    );
  }

  if (count > 1) {
    return (
      <InspectorAside mode={INSPECTOR_MODE.multiple}>
        <MultipleSelection
          selection={selection}
          entry={entry}
          contractsBlocked={contractsBlocked}
          onOpenContracts={onOpenContracts}
          onDelete={onDelete}
        />
      </InspectorAside>
    );
  }

  return (
    <InspectorAside mode={INSPECTOR_MODE.empty}>
      <h2 className="text-title text-text">{t('editor.inspector.nothingSelected')}</h2>
      <p className="text-caption text-faint">{t('editor.inspector.selectHint')}</p>
    </InspectorAside>
  );
}
