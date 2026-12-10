import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from '../../../i18n';
import type { ProjectSchemaEntry } from '../../../model';
import { Button } from '../../../ui/components/button';
import { Dialog, DialogClose } from '../../../ui/components/dialog';
import { Icon } from '../../../ui/components/icon';
import { IconButton } from '../../../ui/components/icon-button';
import { Input } from '../../../ui/components/input';
import { ListItem } from '../../../ui/components/list-item';
import { cx } from '../../../ui/components/styles';

export interface SchemaListProps {
  schemas: readonly ProjectSchemaEntry[];
  activeId: string | null;
  onSelect(id: string): void;
  /** Название уже обрезано по краям и не пустое. */
  onCreate(name: string): void;
  onRename(id: string, name: string): void;
  /** Вызывается только после подтверждения в окне. */
  onDelete(id: string): void;
}

/** Строка ввода названия на месте: Enter сохраняет, Escape отменяет, пустое отклоняется. */
function NameEditor({
  initial,
  onSubmit,
  onCancel,
}: {
  initial: string;
  onSubmit(name: string): void;
  onCancel(): void;
}) {
  const { t } = useTranslation();
  const [value, setValue] = useState(initial);
  const [invalid, setInvalid] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const errorId = useId();

  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onCancel();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const name = value.trim();
      if (name === '') setInvalid(true);
      else onSubmit(name);
    }
  };

  return (
    <div data-testid="schema-name-editor" className="flex flex-col gap-1 [&_label]:sr-only">
      <Input
        ref={ref}
        label={t('editor.left.diagramName')}
        value={value}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? errorId : undefined}
        onChange={(event) => {
          setValue(event.target.value);
          setInvalid(false);
        }}
        onKeyDown={onKeyDown}
        onBlur={onCancel}
      />
      {invalid ? (
        <p id={errorId} role="alert" className="text-caption text-danger">
          {t('editor.left.nameRequired')}
        </p>
      ) : null}
    </div>
  );
}

const actionsClass = 'absolute top-1 right-1 flex gap-1';
// the row of actions shows on hover and focus, and stays shown on the active row
const actionsHidden = 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100';

export function SchemaList({
  schemas,
  activeId,
  onSelect,
  onCreate,
  onRename,
  onDelete,
}: SchemaListProps) {
  const { t } = useTranslation();
  const [creating, setCreating] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<ProjectSchemaEntry | null>(null);

  return (
    <section className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <h2 className="text-caption font-semibold text-muted">{t('editor.left.diagrams')}</h2>
        <IconButton
          icon="plus"
          size={24}
          aria-label={t('editor.left.createDiagram')}
          data-testid="create-schema"
          onClick={() => {
            setRenamingId(null);
            setCreating(true);
          }}
        />
      </div>
      <div data-testid="schema-list" className="flex flex-col gap-1.5">
        {schemas.map((schema) => {
          const active = schema.id === activeId;
          if (schema.id === renamingId) {
            return (
              <NameEditor
                key={schema.id}
                initial={schema.name}
                onSubmit={(name) => {
                  setRenamingId(null);
                  onRename(schema.id, name);
                }}
                onCancel={() => setRenamingId(null)}
              />
            );
          }
          return (
            <div
              key={schema.id}
              data-testid="schema-item"
              data-schema-id={schema.id}
              data-active={active ? 'true' : 'false'}
              className="group relative"
            >
              <ListItem
                selected={active}
                onClick={() => onSelect(schema.id)}
                className={active ? 'pr-14' : 'group-focus-within:pr-14 group-hover:pr-14'}
              >
                <Icon name="sheet" className={active ? 'text-accent' : undefined} />
                <span className="truncate">{schema.name}</span>
              </ListItem>
              <div className={cx(actionsClass, active ? 'opacity-100' : actionsHidden)}>
                <IconButton
                  icon="edit"
                  size={24}
                  aria-label={t('editor.left.rename')}
                  onClick={() => {
                    setCreating(false);
                    setRenamingId(schema.id);
                  }}
                />
                <IconButton
                  icon="trash"
                  size={24}
                  aria-label={t('editor.left.deleteDiagram')}
                  onClick={() => setDeleting(schema)}
                />
              </div>
            </div>
          );
        })}
        {creating ? (
          <NameEditor
            initial=""
            onSubmit={(name) => {
              setCreating(false);
              onCreate(name);
            }}
            onCancel={() => setCreating(false)}
          />
        ) : null}
      </div>
      <Dialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={t('editor.left.deleteDiagram')}
        description={t('editor.left.deleteDiagramConfirm', { name: deleting?.name ?? '' })}
        actions={
          <>
            <DialogClose asChild>
              <Button>{t('common.cancel')}</Button>
            </DialogClose>
            <Button
              variant="danger"
              onClick={() => {
                if (deleting) onDelete(deleting.id);
                setDeleting(null);
              }}
            >
              {t('common.delete')}
            </Button>
          </>
        }
      />
    </section>
  );
}
