import { useState } from 'react';
import type { InspectorSchema } from '../../../common/types/features/editor/inspector-view';
import type { NodeEdgeDirection } from '../../../common/types/features/editor/node-panel';
import type { NodePatch } from '../../../common/types/model/operation-args';
import type { SchemaEdge, SchemaNode } from '../../../common/types/model/schema/schema';
import type { EditorSelection } from '../../../common/types/editor/editor-selection';
import { useTranslation } from '../../../i18n';
import { NODE_TYPES, getEdgeType, getNodeType } from '../../../model/registry';
import { Button } from '../../../ui/components/button';
import { Dialog } from '../../../ui/components/dialog';
import { ListItem } from '../../../ui/components/list-item';
import { Select } from '../../../ui/components/select';
import { AreaField, TextField, TypeFields, typeOptions } from './fields';
import { otherNodeProperties } from './other-properties';
import { Footer, Header, NodeIcon, OtherProperties } from './panel-parts';

function directionOf(edge: SchemaEdge, nodeId: string): NodeEdgeDirection {
  if (getEdgeType(edge.type).arrows === 'both') {
    return 'both';
  }

  return edge.from.node === nodeId ? 'outgoing' : 'incoming';
}

function NodeEdges({
  schema,
  node,
  onSelect,
}: {
  schema: InspectorSchema;
  node: SchemaNode;
  onSelect(selection: EditorSelection): void;
}) {
  const { t } = useTranslation();
  const edges = schema.edges.filter((e) => e.from.node === node.id || e.to.node === node.id);

  return (
    <section className="flex flex-col gap-0.5 border-t border-border pt-3">
      <h3 className="mb-1 text-caption font-semibold text-muted">
        {t('editor.inspector.nodeEdges')}
      </h3>
      {edges.length === 0 ? (
        <p data-testid="inspector-no-edges" className="m-0 text-caption text-faint">
          {t('editor.inspector.noEdges')}
        </p>
      ) : null}
      {edges.map((edge) => {
        const otherId = edge.from.node === node.id ? edge.to.node : edge.from.node;
        const other = schema.nodes.find((n) => n.id === otherId);
        const direction = directionOf(edge, node.id);

        return (
          <ListItem
            key={edge.id}
            data-testid="inspector-edge-row"
            data-edge-id={edge.id}
            data-direction={direction}
            className="justify-between"
            onClick={() => onSelect({ nodes: [], edges: [edge.id] })}
          >
            <span className="truncate">{other?.name ?? otherId}</span>
            <span className="shrink-0 font-mono text-mono text-muted">
              {getEdgeType(edge.type).label}, {t(`editor.inspector.direction.${direction}`)}
            </span>
          </ListItem>
        );
      })}
    </section>
  );
}

export function NodePanel({
  schema,
  node,
  onUpdateNode,
  onDelete,
  onSelect,
}: {
  schema: InspectorSchema;
  node: SchemaNode;
  onUpdateNode(id: string, patch: NodePatch): void;
  onDelete(selection: EditorSelection): void;
  onSelect(selection: EditorSelection): void;
}) {
  const { t } = useTranslation();
  const def = getNodeType(node.type);
  // The type the user picked while the question about its edges is open; the select keeps showing node.type
  const [pendingType, setPendingType] = useState<string | null>(null);
  const nodeEdges = schema.edges.filter((e) => e.from.node === node.id || e.to.node === node.id);
  const edgeCount = nodeEdges.length;
  // The index of the schema carries the number per edge: the document of the contracts is not loaded here (NFR-07)
  const contractTotal = nodeEdges.reduce((sum, e) => sum + (e.contractCount ?? 0), 0);
  // Contracts of an edge to a queue are messages (ux.md:90); one other kind among them makes them contracts
  const onlyMessages = nodeEdges.every((e) => {
    if ((e.contractCount ?? 0) === 0) {
      return true;
    }

    const otherId = e.from.node === node.id ? e.to.node : e.from.node;

    return schema.nodes.find((n) => n.id === otherId)?.type === 'queue';
  });
  const changeType = (type: string) => {
    if (edgeCount > 0 && !getNodeType(type).takesEdges) {
      setPendingType(type);
    } else {
      onUpdateNode(node.id, { type });
    }
  };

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
        fields={def.fields}
        props={node.props}
        onChange={(props) => onUpdateNode(node.id, { props })}
      />
      <OtherProperties
        items={otherNodeProperties(
          node,
          def.fields.map((f) => f.key),
        )}
      />
      <NodeEdges schema={schema} node={node} onSelect={onSelect} />
      <Dialog
        open={pendingType !== null}
        onOpenChange={(next) => {
          if (!next) {
            setPendingType(null);
          }
        }}
        data-testid="change-type-confirm"
        title={t('editor.inspector.changeType.title')}
        description={
          contractTotal === 0
            ? t('editor.inspector.changeType.description', {
                count: edgeCount,
                type: pendingType === null ? '' : getNodeType(pendingType).label,
              })
            : t('editor.inspector.changeType.descriptionWithContracts', {
                type: pendingType === null ? '' : getNodeType(pendingType).label,
                edges: t('editor.inspector.changeType.edgeCount', { count: edgeCount }),
                contracts: t(
                  `editor.inspector.changeType.${onlyMessages ? 'messageCount' : 'contractCount'}`,
                  { count: contractTotal },
                ),
              })
        }
        actions={
          <>
            <Button
              variant="quiet"
              data-testid="change-type-confirm-cancel"
              onClick={() => setPendingType(null)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              data-testid="change-type-confirm-ok"
              onClick={() => {
                // One update: the model removes the edges in the same operation, so one undo restores both
                if (pendingType !== null) {
                  onUpdateNode(node.id, { type: pendingType });
                }

                setPendingType(null);
              }}
            >
              {t('editor.inspector.changeType.confirm')}
            </Button>
          </>
        }
      />
      <Footer
        id={node.id}
        deleteLabel={t('editor.inspector.deleteNode')}
        onDelete={() => onDelete({ nodes: [node.id], edges: [] })}
      />
    </>
  );
}
