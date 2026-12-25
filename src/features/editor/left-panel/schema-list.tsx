import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from '../../../i18n';
import type { ProjectSchemaEntry } from '../../../model';
import { Button } from '../../../ui/components/button';
import { Dialog, DialogClose } from '../../../ui/components/dialog';
import { Icon } from '../../../ui/components/icon';
import { IconButton } from '../../../ui/components/icon-button';
import { Input, isComposingKey } from '../../../ui/components/input';
import { ListItem } from '../../../ui/components/list-item';
import { cx } from '../../../ui/components/styles';

export interface SchemaListProps {
  schemas: readonly ProjectSchemaEntry[];
  activeId: string | null;
  onSelect(id: string): void;
  /**
   * Название уже обрезано по краям и не пустое. `false` (в том числе из промиса) — схема не создана:
   * поле остаётся открытым с введённым текстом.
   */
  onCreate(name: string): Promise<boolean> | boolean;
  /** `false` — не переименована: поле остаётся открытым. */
  onRename(id: string, name: string): Promise<boolean> | boolean;
  /** Вызывается только после подтверждения в окне. `false` — не удалена. */
  onDelete(id: string): Promise<boolean> | boolean;
  /** Taken while a name field or the delete question is open; the returned function lets go. */
  holdFirst?: () => () => void;
}

/** Как `nameKey` в features/projects/same-names.ts: регистр и краевые пробелы не считаются. */
const nameKey = (name: string) => name.trim().toLowerCase();

/** «Схема N»: N — число схем + 1, растёт, пока такое имя занято. */
function suggestedName(names: readonly string[], template: (n: number) => string): string {
  const taken = new Set(names.map(nameKey));
  let n = names.length + 1;
  while (taken.has(nameKey(template(n)))) n += 1;
  return template(n);
}

/**
 * Фокус на соседнюю строку после удаления или на «+», если схем не осталось. Ищется в документе и
 * после такта: удаление открытой схемы открывает другую, и экран рисуется заново вместе со списком
 * (кнопка проекта новой шапки берёт фокус первой, это — после неё).
 */
function focusAfterDelete(neighbourId: string | null) {
  setTimeout(() => {
    const rows = document.querySelectorAll<HTMLElement>('[data-testid="schema-item"]');
    const row = [...rows].find((el) => el.dataset.schemaId === neighbourId);
    const target =
      row?.querySelector<HTMLElement>('button') ??
      document.querySelector<HTMLElement>('[data-testid="create-schema"]');
    target?.focus();
  }, 0);
}

/**
 * Строка ввода названия на месте: Enter и потеря фокуса с непустым текстом сохраняют, Escape отменяет,
 * пустое отклоняется Enter-ом и молча отменяется потерей фокуса. Пока идёт запись, поле неактивно;
 * не удалась — поле остаётся с текстом, повторный Enter повторяет.
 */
function NameEditor({
  initial,
  unchanged,
  otherNames,
  onSubmit,
  onCancel,
}: {
  initial: string;
  /** Потеря фокуса с этим названием ничего не сохраняет (переименование без правки). */
  unchanged?: string;
  /** Названия остальных схем: совпадение показывается предупреждением, сохранение не блокируется. */
  otherNames: readonly string[];
  /** `false` — не вышло: поле остаётся. При успехе его закрывает вызывающий. */
  onSubmit(name: string): Promise<boolean>;
  onCancel(): void;
}) {
  const { t } = useTranslation();
  const [value, setValue] = useState(initial);
  const [invalid, setInvalid] = useState(false);
  // The names as they were on submit, null while nothing is being written: the list gets the new schema
  // before the write answers, and the field must not report it as a duplicate of itself.
  const [sentNames, setSentNames] = useState<readonly string[] | null>(null);
  const pending = sentNames !== null;
  const ref = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const duplicateId = useId();
  // Refs, не состояние: Enter и затем blur при размонтировании приходят в одном такте.
  const running = useRef(false);
  const closed = useRef(false);
  const wasPending = useRef(false);

  const duplicate =
    value.trim() !== '' &&
    (sentNames ?? otherNames).some((other) => nameKey(other) === nameKey(value));

  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  // After a failed write the field is enabled again and gets the focus back. Not inside the commit (a
  // focus event dispatched there re-enters React), and not from whatever took the focus meanwhile (a dialog).
  useEffect(() => {
    const retry = wasPending.current && !pending;
    wasPending.current = pending;
    if (!retry) return;
    const timer = setTimeout(() => {
      const active = document.activeElement;
      if (active === null || active === document.body || active === ref.current)
        ref.current?.focus();
    }, 0);
    return () => clearTimeout(timer);
  }, [pending]);

  const cancel = () => {
    if (closed.current) return;
    closed.current = true;
    onCancel();
  };

  const submit = async (name: string) => {
    if (running.current || closed.current) return;
    running.current = true;
    // A disabled field that still holds the focus is blurred later, by whatever takes the focus (a dialog
    // opened by the write), in the middle of a React commit; blur it here, in the handler, where it is safe.
    ref.current?.blur();
    setSentNames(otherNames);
    const ok = await onSubmit(name).catch(() => false);
    if (ok) {
      closed.current = true;
      return;
    }
    running.current = false;
    setSentNames(null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if ((event.key !== 'Escape' && event.key !== 'Enter') || isComposingKey(event)) return;
    event.preventDefault();
    // Автоповтор зажатой клавиши (и той, что закончила составной ввод) - не новое нажатие.
    if (event.repeat) return;
    if (event.key === 'Escape') {
      cancel();
    } else {
      const name = value.trim();
      if (name === '') setInvalid(true);
      else void submit(name);
    }
  };

  const onBlur = () => {
    if (closed.current || running.current) return;
    const name = value.trim();
    if (name === '' || name === unchanged) cancel();
    else void submit(name);
  };

  return (
    <div
      data-testid="schema-name-editor"
      className="flex flex-col gap-1 [&_label]:sr-only"
      aria-busy={pending || undefined}
    >
      <Input
        ref={ref}
        label={t('editor.left.diagramName')}
        placeholder={t('editor.left.diagramNamePlaceholder')}
        value={value}
        disabled={pending}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? errorId : duplicate ? duplicateId : undefined}
        onChange={(event) => {
          setValue(event.target.value);
          setInvalid(false);
        }}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
      />
      {invalid ? (
        <p id={errorId} role="alert" className="text-caption text-danger">
          {t('editor.left.nameRequired')}
        </p>
      ) : duplicate ? (
        <p id={duplicateId} role="status" className="text-caption text-muted">
          {t('editor.left.nameDuplicate')}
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
  holdFirst,
}: SchemaListProps) {
  const { t } = useTranslation();
  const [creating, setCreating] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<ProjectSchemaEntry | null>(null);
  const names = schemas.map((schema) => schema.name);
  const busy = creating || renamingId !== null || deleting !== null;
  useEffect(() => (busy ? holdFirst?.() : undefined), [busy, holdFirst]);

  const confirmDelete = async (entry: ProjectSchemaEntry) => {
    const index = schemas.findIndex((schema) => schema.id === entry.id);
    const neighbour = schemas[index + 1] ?? schemas[index - 1];
    const ok = await Promise.resolve(onDelete(entry.id)).then(
      (result) => result !== false,
      () => false,
    );
    if (ok) focusAfterDelete(neighbour?.id ?? null);
  };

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
                unchanged={schema.name}
                otherNames={schemas.filter((other) => other.id !== schema.id).map((o) => o.name)}
                onSubmit={async (name) => {
                  const ok = (await onRename(schema.id, name)) !== false;
                  // the user may have moved on to another row while the write ran
                  if (ok) setRenamingId((current) => (current === schema.id ? null : current));
                  return ok;
                }}
                onCancel={() =>
                  setRenamingId((current) => (current === schema.id ? null : current))
                }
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
                <span className="truncate" title={schema.name}>
                  {schema.name}
                </span>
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
            initial={suggestedName(names, (n) => t('editor.left.newDiagramName', { n }))}
            otherNames={names}
            onSubmit={async (name) => {
              const ok = (await onCreate(name)) !== false;
              if (ok) setCreating(false);
              return ok;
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
        description={t('editor.left.deleteDiagramConfirm', {
          name: deleting?.name ?? '',
          index: schemas.findIndex((schema) => schema.id === deleting?.id) + 1,
          total: schemas.length,
        })}
        actions={
          <>
            <DialogClose asChild>
              <Button>{t('common.cancel')}</Button>
            </DialogClose>
            <Button
              variant="danger"
              onClick={() => {
                if (deleting) void confirmDelete(deleting);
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
