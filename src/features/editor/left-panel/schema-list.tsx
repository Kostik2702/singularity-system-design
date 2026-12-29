import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { isOverlayOpen } from '../../../canvas';
import { useTranslation } from '../../../i18n';
import type { ProjectSchemaEntry } from '../../../model';
import { Icon } from '../../../ui/components/icon';
import { IconButton } from '../../../ui/components/icon-button';
import { Input, isComposingKey } from '../../../ui/components/input';
import { ListItem } from '../../../ui/components/list-item';
import { cx } from '../../../ui/components/styles';
import { DeleteSchemaDialog } from './delete-dialog';
import { pointerPressed, somethingBegun, whenReleased } from '../screen/project-session';
import { focusRow, neighbours, screenOf } from './focus-row';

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
  /**
   * Taken while something here would be lost with the open schema: all but the field of a new one (SSD-905).
   * `newer`: something else was chosen since; `closing`: the window is being closed.
   */
  holdOpen?: (newer: (closing?: true) => void) => () => void;
}

/** Как `nameKey` в features/projects/same-names.ts: регистр и краевые пробелы не считаются. */
const nameKey = (name: string) => name.trim().toLowerCase();

/** «Схема N»: N — число схем + 1, растёт, пока такое имя занято. */
function suggestedName(names: readonly string[], template: (n: number) => string): string {
  const taken = new Set(names.map(nameKey));
  let n = names.length + 1;

  while (taken.has(nameKey(template(n)))) {
    n += 1;
  }

  return template(n);
}

/**
 * Строка `id` ушла из списка, а с ней фокус: он переходит на соседнюю, как после удаления (SSD-835, FR-10).
 * Ждёт два такта: окно вопроса возвращает фокус туда, откуда его взяло, только после первого.
 */
function rowLeft(el: Element, id: string, ids: readonly string[]) {
  const alive = screenOf(el);

  setTimeout(() => {
    setTimeout(() => {
      if (!alive()) {
        return;
      }

      const active = document.activeElement;

      if (active !== null && active !== document.body) {
        return;
      }

      // не селектором: id в project.json - любая строка
      const rows = [...document.querySelectorAll<HTMLElement>('[data-schema-id]')];

      if (!rows.some((row) => row.dataset.schemaId === id)) {
        focusRow(ids);
      }
    }, 0);
  }, 0);
}

/** Строка, которую держит открытое поле названия или вопрос об удалении, и её место при открытии. */
interface Held {
  entry: ProjectSchemaEntry;
  at: number;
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
  onLeaving,
}: {
  initial: string;
  /** Потеря фокуса с этим названием ничего не сохраняет (переименование без правки). */
  unchanged?: string;
  /** Названия остальных схем: совпадение показывается предупреждением, сохранение не блокируется. */
  otherNames: readonly string[];
  /** `false` — не вышло: поле остаётся. При успехе его закрывает вызывающий. */
  onSubmit(name: string): Promise<boolean>;
  onCancel(): void;
  /** The field lost the focus to a press and leaves at its release. */
  onLeaving?(): void;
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
  const mounted = useRef(false);
  // the latest press since the field is there was past it: only such a one confirms under a window
  const pressedPast = useRef(false);
  // the selection of the field while a window that nobody pressed for has its focus (SSD-905, G-39)
  const [under, setUnder] = useState<[number | null, number | null] | null>(null);

  useEffect(() => {
    if (under === null) {
      return;
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    const back = () => {
      if (timer !== undefined || isOverlayOpen()) {
        return;
      }

      // two ticks: the window gives the focus back after the first one, and may select the whole text
      timer = setTimeout(() => {
        timer = setTimeout(() => {
          timer = undefined;

          if (isOverlayOpen()) {
            return;
          }

          setUnder(null);
          ref.current?.focus();
          ref.current?.setSelectionRange(...under);
        }, 0);
      }, 0);
    };

    const observer = new MutationObserver(back);

    observer.observe(document.body, { childList: true, subtree: true, attributes: true });
    back();

    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [under]);

  const duplicate =
    value.trim() !== '' &&
    (sentNames ?? otherNames).some((other) => nameKey(other) === nameKey(value));

  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  useEffect(() => {
    const press = (event: Event) => {
      pressedPast.current = event.target !== ref.current;
    };

    document.addEventListener('pointerdown', press, true);

    return () => document.removeEventListener('pointerdown', press, true);
  }, []);

  useEffect(() => {
    mounted.current = true;

    return () => {
      mounted.current = false;
    };
  }, []);

  // After a failed write the field is enabled again and gets the focus back. Not inside the commit (a
  // focus event dispatched there re-enters React), and not from whatever took the focus meanwhile (a dialog).
  useEffect(() => {
    const retry = wasPending.current && !pending;

    wasPending.current = pending;

    if (!retry) {
      return;
    }

    const timer = setTimeout(() => {
      const active = document.activeElement;

      if (active === null || active === document.body || active === ref.current) {
        ref.current?.focus();
      }
    }, 0);

    return () => clearTimeout(timer);
  }, [pending]);

  const cancel = () => {
    if (closed.current) {
      return;
    }

    closed.current = true;
    onCancel();
  };

  const submit = async (name: string) => {
    if (running.current || closed.current) {
      return;
    }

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
    if ((event.key !== 'Escape' && event.key !== 'Enter') || isComposingKey(event)) {
      return;
    }

    event.preventDefault();

    // Автоповтор зажатой клавиши (и той, что закончила составной ввод) - не новое нажатие.
    if (event.repeat) {
      return;
    }

    if (event.key === 'Escape') {
      cancel();
    } else {
      const name = value.trim();

      if (name === '') {
        setInvalid(true);
      } else {
        void submit(name);
      }
    }
  };

  const onBlur = (event: FocusEvent<HTMLInputElement>) => {
    if (closed.current || running.current) {
      return;
    }

    // a window that came over the field by itself or by a key confirms and cancels nothing; a press does
    if (isOverlayOpen() && !(pressedPast.current && pointerPressed())) {
      setUnder([event.target.selectionStart, event.target.selectionEnd]);

      return;
    }

    const name = value.trim();

    if (name !== '' && name !== unchanged) {
      void submit(name);
    } else if (name !== '' && !duplicate) {
      cancel();
    } else {
      // the field and its words leave the column: not while the palette below is pressed (SSD-878)
      onLeaving?.();
      whenReleased(() => {
        if (mounted.current && document.activeElement !== ref.current) {
          cancel();
        }
      });
    }
  };

  let describedBy: string | undefined;
  let nameNote: ReactNode = null;

  if (invalid) {
    describedBy = errorId;
    nameNote = (
      <p id={errorId} role="alert" className="text-caption text-danger">
        {t('editor.left.nameRequired')}
      </p>
    );
  } else if (duplicate) {
    describedBy = duplicateId;
    nameNote = (
      <p id={duplicateId} role="status" className="text-caption text-muted">
        {t('editor.left.nameDuplicate')}
      </p>
    );
  }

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
        aria-describedby={describedBy}
        onChange={(event) => {
          setValue(event.target.value);
          setInvalid(false);
        }}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
      />
      {nameNote}
    </div>
  );
}

const actionsClass = 'absolute top-1 right-1 flex gap-1';
// the row of actions shows on hover and focus, and stays shown on the active row
const actionsHidden = 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100';

// High contrast: the buttons lie on the Highlight of the open row, and their own colours would be lost on it.
const actionOnFill =
  'forced-colors:forced-color-adjust-none forced-colors:bg-transparent! forced-colors:text-[HighlightText]! forced-colors:border-[HighlightText]! forced-colors:outline-[HighlightText]';

export function SchemaList({
  schemas,
  activeId,
  onSelect,
  onCreate,
  onRename,
  onDelete,
  holdFirst,
  holdOpen,
}: SchemaListProps) {
  const { t } = useTranslation();
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<Held | null>(null);
  const [deleting, setDeleting] = useState<Held | null>(null);
  const section = useRef<HTMLElement>(null);
  // The rows there were when the new name was sent. A later one is not drawn while the field is there: it would
  // move the palette below under a pressed pointer (SSD-878).
  const [sentOver, setSentOver] = useState<ReadonlySet<string> | null>(null);
  // "+" pressed on a field that is about to leave opens a new one in its place
  const leaving = useRef(false);
  const [round, setRound] = useState(0);
  // такая строка не уходит из-под рук, когда схему убрали из проекта (G-39)
  const rows = [renaming, deleting].reduce(
    (list, held) =>
      held === null || list.some((schema) => schema.id === held.entry.id)
        ? list
        : [...list.slice(0, held.at), held.entry, ...list.slice(held.at)],
    schemas,
  );
  const names = rows.map((schema) => schema.name);
  const busy = creating || renaming !== null || deleting !== null;

  useEffect(() => (busy ? holdFirst?.() : undefined), [busy, holdFirst]);
  // "+" pressed while a schema is being created: its field opens after that, unless something else is chosen
  const [again, setAgain] = useState(false);
  const wanted = useRef(false);
  const want = useCallback((next: boolean) => {
    wanted.current = next;
    setAgain(next);
  }, []);
  const over = renaming !== null || deleting !== null || again;

  useEffect(
    () =>
      over
        ? holdOpen?.((closing) => {
            // the close may come before the creation has decided: the second "+" keeps its hold till then
            if (closing) {
              wanted.current = false;
            } else {
              want(false);
            }
          })
        : undefined,
    [over, holdOpen, want],
  );

  // the row chosen here takes the focus on its screen when nothing holds it: a click in WebKit leaves it nowhere, and
  // the project button of the new top bar, whose effect runs after this one, would take it (SSD-945)
  const chosen = useRef<string | null>(null);

  useEffect(() => {
    if (activeId === null || chosen.current !== activeId) {
      return;
    }

    chosen.current = null;
    const active = document.activeElement;

    if (active !== null && active !== document.body) {
      return;
    }

    // not `focusRow`: the list keeps its scroll here (FR-8). By dataset, not a selector: an id is any string
    const rows = [...(section.current?.querySelectorAll<HTMLElement>('[data-schema-id]') ?? [])];
    const row = rows.find((el) => el.dataset.schemaId === activeId);

    row?.querySelector('button')?.focus({ preventScroll: true });
  }, [activeId]);

  /** Поле или вопрос закрыты: строка, которую они одни держали, уходит. */
  const letGo = (held: Held | null) => {
    if (held === null || schemas.some((schema) => schema.id === held.entry.id)) {
      return;
    }

    if (section.current) {
      rowLeft(section.current, held.entry.id, neighbours(rows, held.entry.id));
    }
  };

  const closeName = (id: string) =>
    setRenaming((current) => (current?.entry.id === id ? null : current));

  const confirmDelete = async (entry: ProjectSchemaEntry) => {
    const ids = neighbours(rows, entry.id);
    // до записи: после неё экрана может уже не быть
    const alive = section.current && screenOf(section.current);
    // a row or a type of the palette pressed while the deletion runs: the focus is theirs (SSD-949, FR-7)
    let pressed = false;
    const press = () => {
      pressed = true;
    };

    document.addEventListener('pointerdown', press, true);
    const ok = await Promise.resolve(onDelete(entry.id)).then(
      (result) => result !== false,
      () => false,
    );

    document.removeEventListener('pointerdown', press, true);

    // после такта: удаление открытой схемы открывает другую, и экран рисуется заново вместе со списком
    // (кнопка проекта новой шапки берёт фокус первой, это — после неё)
    if (ok) {
      setTimeout(() => {
        // not out of a name field or a window begun meanwhile (SSD-905)
        if (isOverlayOpen() || document.activeElement?.matches('input, textarea')) {
          return;
        }

        // nor from where the keys went meanwhile in this column (SSD-949)
        if (pressed || section.current?.parentElement?.contains(document.activeElement)) {
          return;
        }

        if (alive?.()) {
          focusRow(ids);
        }
      }, 0);
    }
  };

  return (
    <section ref={section} className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <h2 className="text-caption font-semibold text-muted">{t('editor.left.diagrams')}</h2>
        <IconButton
          icon="plus"
          size={24}
          aria-label={t('editor.left.createDiagram')}
          data-testid="create-schema"
          onClick={(event) => {
            somethingBegun();
            setRenaming(null);

            if (sentOver !== null) {
              // the second click of a double one is not a second "+" (G-35)
              if (event.detail <= 1) {
                want(true);
              }

              return;
            }

            setCreating(true);

            if (leaving.current) {
              setRound((n) => n + 1);
            }

            leaving.current = false;
          }}
        />
      </div>
      <div data-testid="schema-list" className="flex flex-col gap-1.5">
        {rows.map((schema, at) => {
          const active = schema.id === activeId;

          if (schema.id === renaming?.entry.id) {
            return (
              <NameEditor
                key={schema.id}
                initial={schema.name}
                unchanged={schema.name}
                otherNames={rows.filter((other) => other.id !== schema.id).map((o) => o.name)}
                onSubmit={async (name) => {
                  const ok = (await onRename(schema.id, name)) !== false;

                  // the user may have moved on to another row while the write ran
                  if (ok) {
                    closeName(schema.id);
                  }

                  return ok;
                }}
                onCancel={() => {
                  letGo(renaming);
                  closeName(schema.id);
                }}
              />
            );
          }

          return (
            <div
              key={schema.id}
              data-testid="schema-item"
              data-schema-id={schema.id}
              data-active={active ? 'true' : 'false'}
              className={cx(
                'group relative',
                creating && sentOver !== null && !sentOver.has(schema.id) && 'hidden',
              )}
              // cleanup зовётся до удаления узла: фокус ещё в нём
              ref={(el) => () => {
                if (el?.contains(document.activeElement)) {
                  rowLeft(el, schema.id, neighbours(rows, schema.id));
                }
              }}
            >
              <ListItem
                selected={active}
                onClick={() => {
                  chosen.current = schema.id;
                  onSelect(schema.id);
                }}
                className={active ? 'pr-14' : 'group-focus-within:pr-14 group-hover:pr-14'}
              >
                <Icon
                  name="sheet"
                  className={active ? 'text-accent forced-colors:text-[HighlightText]' : undefined}
                />
                <span className="truncate" title={schema.name}>
                  {schema.name}
                </span>
              </ListItem>
              <div className={cx(actionsClass, active ? 'opacity-100' : actionsHidden)}>
                <IconButton
                  icon="edit"
                  size={24}
                  className={active ? actionOnFill : undefined}
                  aria-label={t('editor.left.rename')}
                  onClick={() => {
                    somethingBegun();
                    want(false);
                    setCreating(false);
                    setRenaming({ entry: schema, at });
                  }}
                />
                <IconButton
                  icon="trash"
                  size={24}
                  className={active ? actionOnFill : undefined}
                  aria-label={t('editor.left.deleteDiagram')}
                  onClick={() => {
                    somethingBegun();
                    want(false);
                    setDeleting({ entry: schema, at });
                  }}
                />
              </div>
            </div>
          );
        })}
        {creating ? (
          <NameEditor
            key={round}
            initial={suggestedName(names, (n) => t('editor.left.newDiagramName', { n }))}
            otherNames={names}
            onSubmit={async (name) => {
              leaving.current = false;
              setSentOver(new Set(schemas.map((schema) => schema.id)));
              const ok = (await onCreate(name)) !== false;

              setSentOver(null);
              // not under a window: the field would lose the focus to it and write its suggested name
              const more = wanted.current && !isOverlayOpen();

              want(false);

              if (more) {
                // after a failure the field that is still there stays; a closed one gives way to a new one
                setCreating(true);

                if (ok) {
                  setRound((n) => n + 1);
                }
              } else if (ok) {
                setCreating(false);
              }

              return ok;
            }}
            onCancel={() => setCreating(false)}
            onLeaving={() => {
              leaving.current = true;
            }}
          />
        ) : null}
      </div>
      <DeleteSchemaDialog
        schemas={rows}
        schema={deleting?.entry ?? null}
        onConfirm={(entry) => void confirmDelete(entry)}
        onClose={() => {
          letGo(deleting);
          setDeleting(null);
        }}
      />
    </section>
  );
}
