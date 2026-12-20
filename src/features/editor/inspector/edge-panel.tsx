import { useId, useState } from 'react';
import { useTranslation } from '../../../i18n';
import type { EditorSelection } from '../../../editor';
import type { ContractSelection } from '../../../model';
import type { SchemaEdge } from '../../../model';
import type { EdgePatch } from '../../../model/ops';
import { EDGE_TYPES, getEdgeType } from '../../../model/registry';
import { Button } from '../../../ui/components/button';
import { Icon } from '../../../ui/components/icon';
import { Select } from '../../../ui/components/select';
import { ContractsEntry, type EntryBlocked } from './contracts-entry';
import { AreaField, TextField, TypeFields, typeOptions } from './fields';
import type { InspectorEntry, InspectorSchema } from './inspector-view';
import { otherEdgeProperties } from './other-properties';
import { EndButton, Footer, Header, OtherProperties } from './panel-parts';

export function EdgePanel({
  schema,
  edge,
  onUpdateEdge,
  onDelete,
  onSelect,
  onResetBends,
  onReverseEdge,
  entry,
  blocked,
  onOpenContracts,
}: {
  schema: InspectorSchema;
  edge: SchemaEdge;
  onUpdateEdge(id: string, patch: EdgePatch): void;
  onDelete(selection: EditorSelection): void;
  onSelect(selection: EditorSelection): void;
  onResetBends?(id: string): void;
  /** Undefined: the step is done; a promise: the contracts are being read, the button waits for it. */
  onReverseEdge?(id: string): Promise<void> | undefined;
  entry?: InspectorEntry;
  blocked?: EntryBlocked;
  onOpenContracts?(selection: ContractSelection): void;
}) {
  const { t } = useTranslation();
  const def = getEdgeType(edge.type);
  const loop = edge.from.node === edge.to.node;
  const [reversing, setReversing] = useState(false);
  const loopHintId = useId();
  const reverse = () => {
    if (loop || reversing) return;
    const pending = onReverseEdge?.(edge.id);
    if (pending === undefined) return;
    setReversing(true);
    void pending.finally(() => setReversing(false));
  };
  return (
    <>
      <Header
        icon={
          <span className="grid size-control-md shrink-0 place-items-center rounded-md bg-field text-muted">
            <Icon name="export" className="-rotate-90" />
          </span>
        }
        title={edge.name ?? t('editor.inspector.edgeUnnamed')}
        caption={t('editor.inspector.selectedEdge')}
      />
      {entry !== undefined && onOpenContracts !== undefined ? (
        <ContractsEntry entry={entry} blocked={blocked} onOpen={onOpenContracts} />
      ) : null}
      <Select
        label={t('editor.inspector.type')}
        data-testid="inspector-type"
        value={edge.type}
        options={typeOptions(EDGE_TYPES, edge.type)}
        onValueChange={(type) => onUpdateEdge(edge.id, { type })}
      />
      <TextField
        label={t('editor.inspector.name')}
        testId="inspector-name"
        value={edge.name ?? ''}
        onCommit={(name) => onUpdateEdge(edge.id, { name })}
      />
      <AreaField
        label={t('editor.inspector.description')}
        testId="inspector-description"
        value={edge.description ?? ''}
        onCommit={(description) => onUpdateEdge(edge.id, { description })}
      />
      <TypeFields
        fields={def.fields}
        props={edge.props}
        onChange={(props) => onUpdateEdge(edge.id, { props })}
      />
      <OtherProperties
        items={otherEdgeProperties(
          edge,
          def.fields.map((f) => f.key),
        )}
      />
      <EndButton
        label={t('editor.inspector.from')}
        testId="inspector-from"
        schema={schema}
        nodeId={edge.from.node}
        onSelect={onSelect}
      />
      <EndButton
        label={t('editor.inspector.to')}
        testId="inspector-to"
        schema={schema}
        nodeId={edge.to.node}
        onSelect={onSelect}
      />
      {onReverseEdge ? (
        <>
          {/* aria-disabled and not disabled: a button that cannot act still takes the focus and is read out */}
          <Button
            data-testid="inspector-reverse"
            aria-disabled={loop || reversing ? true : undefined}
            aria-busy={reversing ? true : undefined}
            aria-describedby={loop ? loopHintId : undefined}
            className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            onClick={reverse}
          >
            {t('editor.inspector.reverseEdge')}
          </Button>
          {loop ? (
            <p
              id={loopHintId}
              data-testid="inspector-reverse-loop"
              className="text-caption text-muted"
            >
              {t('editor.inspector.reverseLoop')}
            </p>
          ) : null}
        </>
      ) : null}
      {schema.bends === true && onResetBends ? (
        <Button data-testid="inspector-reset-bends" onClick={() => onResetBends(edge.id)}>
          {t('editor.inspector.resetBends')}
        </Button>
      ) : null}
      <p data-testid="inspector-bend-hint" className="text-caption text-muted">
        {t('editor.inspector.bendHint')}
      </p>
      <Footer
        id={edge.id}
        deleteLabel={t('editor.inspector.deleteEdge')}
        onDelete={() => onDelete({ nodes: [], edges: [edge.id] })}
      />
    </>
  );
}
