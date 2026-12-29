import { useId } from 'react';
import type { ContractsEntryBlocked } from '../../../common/types/features/editor/contracts-entry';
import type {
  InspectorEntry,
  InspectorSchema,
} from '../../../common/types/features/editor/inspector-view';
import type { ContractSelection } from '../../../common/types/model/contracts/selection';
import type { EdgePatch } from '../../../common/types/model/operation-args';
import type { SchemaEdge } from '../../../common/types/model/schema/schema';
import type { EditorSelection } from '../../../common/types/editor/editor-selection';
import { useTranslation } from '../../../i18n';
import { EDGE_TYPES, getEdgeType } from '../../../model/registry';
import { Button } from '../../../ui/components/button';
import { Icon } from '../../../ui/components/icon';
import { Select } from '../../../ui/components/select';
import { ContractsEntry } from './contracts-entry';
import { AreaField, TextField, TypeFields, typeOptions } from './fields';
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
  reversePending,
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
  /** Undefined: the step is done; a promise: the contracts are being read (`reversePending` tells the panel). */
  onReverseEdge?(id: string): Promise<void> | undefined;
  /** A reversal of any edge waits for the contracts: the button is busy and does nothing, on this edge too. */
  reversePending?: boolean;
  entry?: InspectorEntry;
  blocked?: ContractsEntryBlocked;
  onOpenContracts?(selection: ContractSelection): void;
}) {
  const { t } = useTranslation();
  const def = getEdgeType(edge.type);
  const loop = edge.from.node === edge.to.node;
  const loopHintId = useId();
  const reverse = () => {
    if (loop || reversePending) {
      return;
    }

    void onReverseEdge?.(edge.id);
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
            aria-disabled={loop || reversePending ? true : undefined}
            aria-busy={reversePending ? true : undefined}
            aria-describedby={loop ? loopHintId : undefined}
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
