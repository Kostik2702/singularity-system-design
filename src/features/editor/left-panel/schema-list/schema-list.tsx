import type { SchemaListProps } from '@/common/types/features/editor/left-panel/schema-list';
import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import { useTranslation } from '@/i18n';
import { IconButton } from '@/ui/components/icon-button';
import { DeleteSchemaDialog } from '@/features/editor/left-panel/delete-dialog';
import { neighbours } from '@/features/editor/left-panel/focus-row';
import { NameEditor } from './name-editor';
import { passFocusOn, useChosenRow } from './row-focus';
import { suggestedName } from './schema-names';
import { ACTION_SIZE_PX, SchemaRow } from './schema-row';
import { useHeldRows } from './use-held-rows';
import { useListActions } from './use-list-actions';
import { useNewSchema } from './use-new-schema';

export function SchemaList(props: SchemaListProps) {
  const { schemas, activeId, onSelect, onCreate, onRename, onDelete, holdFirst, holdOpen } = props;
  const { t } = useTranslation();
  const held = useHeldRows({ schemas, onRename });
  const hasHeldRow = held.renaming !== null || held.deleting !== null;
  const creation = useNewSchema({
    schemas,
    onCreate,
    hasHeldRow,
    stopRenaming: () => held.setRenaming(null),
    holdFirst,
    holdOpen,
  });
  const { section, select } = useChosenRow(activeId, onSelect);
  const actions = useListActions({ held, creation, section, onDelete });
  const { rows } = held;
  const names = rows.map((schema) => schema.name);

  function nameNumbered(number: number) {
    return t('editor.left.newDiagramName', { n: number });
  }

  function drawRow(schema: ProjectSchemaEntry, at: number) {
    if (schema.id === held.renaming?.entry.id) {
      return (
        <NameEditor
          key={schema.id}
          renamedId={schema.id}
          initial={schema.name}
          unchanged={schema.name}
          otherNames={rows.filter((other) => other.id !== schema.id).map((other) => other.name)}
          onSubmit={(name) => held.renameSchema(schema.id, name)}
          onCancel={() => actions.cancelRename(schema.id)}
        />
      );
    }

    return (
      <SchemaRow
        key={schema.id}
        schema={schema}
        isActive={schema.id === activeId}
        isHidden={creation.isRowHidden(schema.id)}
        onSelect={select}
        onRename={() => actions.startRename({ entry: schema, at })}
        onDelete={() => actions.startDelete({ entry: schema, at })}
        onGone={(element) => passFocusOn(element, schema.id, neighbours(rows, schema.id))}
      />
    );
  }

  function drawNewRow() {
    if (!creation.isCreating) {
      return null;
    }

    return (
      <NameEditor
        key={creation.round}
        initial={suggestedName(names, nameNumbered)}
        otherNames={names}
        {...creation.fieldActions}
      />
    );
  }

  return (
    <section ref={section} className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <h2 className="text-caption font-semibold text-muted">{t('editor.left.diagrams')}</h2>
        <IconButton
          icon="plus"
          size={ACTION_SIZE_PX}
          aria-label={t('editor.left.createDiagram')}
          data-testid="create-schema"
          onClick={(event) => creation.pressPlus(event.detail)}
        />
      </div>
      <div data-testid="schema-list" className="flex flex-col gap-1.5">
        {rows.map(drawRow)}
        {drawNewRow()}
      </div>
      <DeleteSchemaDialog
        schemas={rows}
        schema={held.deleting?.entry ?? null}
        onConfirm={actions.confirmDelete}
        onClose={actions.closeDelete}
      />
    </section>
  );
}
