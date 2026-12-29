import { useState } from 'react';
import type { NodePanelProps } from '../../../common/types/features/editor/node-panel';
import { useTranslation } from '../../../i18n';
import { NODE_TYPES, getNodeType } from '../../../model/registry';
import { Select } from '../../../ui/components/select';
import { ChangeTypeDialog } from './change-type-dialog';
import { linksOf } from './edge-ends';
import { AreaField, TextField, TypeFields, typeOptions } from './fields';
import { NodeEdges } from './node-edges';
import { otherNodeProperties } from './other-properties';
import { Footer, Header, NodeIcon, OtherProperties } from './panel-parts';

export function NodePanel({ schema, node, onUpdateNode, onDelete, onSelect }: NodePanelProps) {
  const { t } = useTranslation();
  const definition = getNodeType(node.type);
  // The type the user picked while the question about its edges is open; the select keeps showing node.type
  const [pendingType, setPendingType] = useState<string | null>(null);
  const nodeEdges = linksOf(schema.edges, node.id);

  function changeType(type: string) {
    if (nodeEdges.length > 0 && !getNodeType(type).takesEdges) {
      setPendingType(type);
    } else {
      onUpdateNode(node.id, { type });
    }
  }

  function cancelTypeChange() {
    setPendingType(null);
  }

  function confirmTypeChange() {
    // One update: the model removes the edges in the same operation, so one undo restores both
    if (pendingType !== null) {
      onUpdateNode(node.id, { type: pendingType });
    }

    setPendingType(null);
  }

  return (
    <>
      <Header
        icon={<NodeIcon typeKey={node.type} />}
        title={node.name}
        caption={t('editor.inspector.selectedNode')}
      />
      <TextField
        label={t('editor.inspector.name')}
        testId="inspector-name"
        value={node.name}
        allowEmpty={false}
        onCommit={(name) => onUpdateNode(node.id, { name })}
      />
      <Select
        label={t('editor.inspector.type')}
        data-testid="inspector-type"
        value={node.type}
        options={typeOptions(NODE_TYPES, node.type)}
        onValueChange={changeType}
      />
      <AreaField
        label={t('editor.inspector.description')}
        testId="inspector-description"
        value={node.description ?? ''}
        onCommit={(description) => onUpdateNode(node.id, { description })}
      />
      <TypeFields
        fields={definition.fields}
        props={node.props}
        onChange={(props) => onUpdateNode(node.id, { props })}
      />
      <OtherProperties
        items={otherNodeProperties(
          node,
          definition.fields.map((field) => field.key),
        )}
      />
      <NodeEdges schema={schema} node={node} onSelect={onSelect} />
      <ChangeTypeDialog
        schema={schema}
        node={node}
        edges={nodeEdges}
        pendingType={pendingType}
        onCancel={cancelTypeChange}
        onConfirm={confirmTypeChange}
      />
      <Footer
        id={node.id}
        deleteLabel={t('editor.inspector.deleteNode')}
        onDelete={() => onDelete({ nodes: [node.id], edges: [] })}
      />
    </>
  );
}
