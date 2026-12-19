import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { FIELD_TYPES, ID_PREFIX, newId, type ContractPath } from '../../model';
import { Button } from '../../ui/components/button';
import { DataTable, type DataTableRow } from '../../ui/components/data-table';
import { Icon } from '../../ui/components/icon';
import { IconButton } from '../../ui/components/icon-button';
import { Input } from '../../ui/components/input';
import { Notice } from '../../ui/components/notice';
import { SegmentedControl } from '../../ui/components/segmented';
import { Select } from '../../ui/components/select';
import { Switch } from '../../ui/components/switch';
import { Textarea } from '../../ui/components/textarea';
import { registerDraftFlusher } from './draft-flush';
import { useEdit } from './edit-context';
import { getAt, isJsonText, partsAt, pathKey, str, type Raw } from './edit-support';

const WARN_KEYS: Readonly<Record<string, string>> = {
  path_no_slash: 'warn.pathSlash',
  path_param_undeclared: 'warn.paramUndescribed',
  status_range: 'warn.codeRange',
  duplicate_status: 'warn.duplicateStatus',
  duplicate_field: 'warn.duplicateName',
  field_no_name: 'warn.unnamedField',
};

/** Проверки модели под своим полем: предупреждения, ничего не блокируют (FR-34, ОВ-16). */
export function FieldWarnings({ path }: { path: ContractPath }): ReactNode {
  const { warnings, t } = useEdit();
  const key = pathKey(path);
  const here = warnings.filter((w) => pathKey(w.path as ContractPath) === key);
  if (here.length === 0) return null;
  return (
    <>
      {here.map((w, i) => {
        const base = WARN_KEYS[w.code];
        const name = typeof w.params?.['name'] === 'string' ? w.params['name'] : null;
        const text =
          base === undefined
            ? w.code
            : w.code === 'duplicate_field' && name !== null
              ? `${t(base)}: ${name}`
              : t(base, w.params);
        return (
          <Notice key={`${w.code}-${i}`} view="inline" tone="warning">
            {text}
          </Notice>
        );
      })}
    </>
  );
}

interface TextDraft {
  draft: string;
  value: string;
  deferred: boolean;
  commit: (text: string) => void;
}

function flushTextDraft(ref: { current: TextDraft }): void {
  const now = ref.current;
  if (!now.deferred || now.draft === now.value) return;
  now.commit(now.draft);
}

/**
 * Текст поля контракта. Сообщение очереди (`deferred`): набранное живёт в черновике и уходит в модель одной командой
 * при уходе с поля, а при исчезновении поля и Ctrl+S - через черновые сбрасыватели (FR-98): совпадение содержимого
 * копий проверяется при уходе, не на каждое нажатие (FR-71, Д-06). Остальные контракты пишут на каждое нажатие.
 */
function useFieldText(value: string, deferred: boolean, commit: (text: string) => void) {
  const [draft, setDraft] = useState(value);
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    // значение в модели изменилось не здесь (отмена, правка группы): черновик следует за ним
    setSeen(value);
    setDraft(value);
  }
  const latest = useRef<TextDraft>({ draft, value, deferred, commit });
  useEffect(() => {
    latest.current = { draft, value, deferred, commit };
  });
  useEffect(() => {
    const flush = () => flushTextDraft(latest);
    const unregister = registerDraftFlusher(flush);
    return () => {
      unregister();
      flush();
    };
  }, []);
  return {
    value: deferred ? draft : value,
    onChange: (text: string) => (deferred ? setDraft(text) : commit(text)),
    onBlur: () => flushTextDraft(latest),
  };
}

/** Однострочное поле ячейки блока полей: текст по правилам `useFieldText`. */
function DraftInput({
  value,
  onCommit,
  ...rest
}: Omit<ComponentProps<typeof Input>, 'value' | 'onChange' | 'onBlur'> & {
  value: string;
  onCommit: (text: string) => void;
}) {
  const text = useFieldText(value, useEdit().queue !== null, onCommit);
  return (
    <Input
      {...rest}
      value={text.value}
      onChange={(e) => text.onChange(e.target.value)}
      onBlur={text.onBlur}
    />
  );
}

function useFirst(path: ContractPath): { 'data-focus'?: string } {
  const { firstKey } = useEdit();
  return pathKey(path) === firstKey ? { 'data-focus': 'field' } : {};
}

export function TextField({
  path,
  label,
  mono,
  hideLabel,
  numeric,
}: {
  path: ContractPath;
  label: string;
  mono?: boolean;
  hideLabel?: boolean;
  numeric?: boolean;
}) {
  const ctx = useEdit();
  const raw = getAt(ctx.raw, path);
  const value = numeric ? (typeof raw === 'number' ? String(raw) : '') : str(raw);
  const field = useFieldText(value, !numeric && ctx.queue !== null, (text) => ctx.set(path, text));
  return (
    <div className="flex flex-col gap-1">
      <Input
        label={label}
        hideLabel={hideLabel}
        value={field.value}
        className={mono ? 'font-mono' : undefined}
        {...(numeric ? { inputMode: 'numeric' as const } : {})}
        {...useFirst(path)}
        onChange={(e) => {
          const text = e.target.value;
          if (!numeric) return field.onChange(text);
          const digits = text.replace(/\D/g, '');
          ctx.set(path, digits === '' ? undefined : Number(digits));
        }}
        onBlur={field.onBlur}
      />
      <FieldWarnings path={path} />
    </div>
  );
}

export function AreaField({
  path,
  label,
  mono,
  rows,
}: {
  path: ContractPath;
  label: string;
  mono?: boolean;
  rows?: number;
}) {
  const ctx = useEdit();
  const field = useFieldText(str(getAt(ctx.raw, path)), ctx.queue !== null, (text) =>
    ctx.set(path, text),
  );
  return (
    <div className="flex flex-col gap-1">
      <Textarea
        label={label}
        value={field.value}
        className={mono ? 'font-mono' : undefined}
        {...(rows === undefined ? {} : { rows })}
        {...useFirst(path)}
        onChange={(e) => field.onChange(e.target.value)}
        onBlur={field.onBlur}
      />
      <FieldWarnings path={path} />
    </div>
  );
}

/** Пример: текст как введён; предупреждение «пример - не JSON» не блокирует (FR-16). */
export function ExampleField({ path, label }: { path: ContractPath; label: string }) {
  const ctx = useEdit();
  const text = str(getAt(ctx.raw, path));
  return (
    <div className="flex flex-col gap-1">
      <AreaField path={path} label={label} mono rows={4} />
      {text.trim() !== '' && !isJsonText(text) ? (
        <Notice view="inline" tone="warning">
          {ctx.t('warn.notJson')}
        </Notice>
      ) : null}
    </div>
  );
}

export function PickField({
  path,
  label,
  options,
  hideLabel,
}: {
  path: ContractPath;
  label: string;
  options: readonly { value: string; label: string }[];
  hideLabel?: boolean;
}) {
  const ctx = useEdit();
  return (
    <div className="flex flex-col gap-1">
      <Select
        label={label}
        hideLabel={hideLabel}
        options={[...options]}
        value={str(getAt(ctx.raw, path))}
        {...useFirst(path)}
        onValueChange={(v) => ctx.set(path, v)}
      />
      <FieldWarnings path={path} />
    </div>
  );
}

export function SegField({
  path,
  label,
  options,
}: {
  path: ContractPath;
  label: string;
  options: readonly { value: string; label: string }[];
}) {
  const ctx = useEdit();
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-1">
      <span aria-hidden="true" className="text-caption text-muted">
        {label}
      </span>
      <SegmentedControl
        aria-label={label}
        options={[...options]}
        value={str(getAt(ctx.raw, path))}
        {...useFirst(path)}
        onValueChange={(v) => ctx.set(path, v)}
      />
    </div>
  );
}

const rawOptions = (values: readonly string[]) => values.map((v) => ({ value: v, label: v }));

/** Кнопки порядка части: вверх, вниз (FR-40, Should). */
function MoveButtons({
  index,
  total,
  onMove,
}: {
  index: number;
  total: number;
  onMove: (to: number) => void;
}) {
  const { t } = useEdit();
  return (
    <>
      <IconButton
        icon="chevron-down"
        size={24}
        aria-label={t('moveUp')}
        className="rotate-180"
        disabled={index <= 0}
        onClick={() => onMove(index - 1)}
      />
      <IconButton
        icon="chevron-down"
        size={24}
        aria-label={t('moveDown')}
        disabled={index >= total - 1}
        onClick={() => onMove(index + 1)}
      />
    </>
  );
}

/** Блок полей: таблица правки с подписями колонок, скрытыми у ячеек, и «Добавить поле» (ux.md §2.3, п. 4). */
export function FieldBlock({ path, label }: { path: ContractPath; label: string }) {
  const ctx = useEdit();
  const { t } = ctx;
  const fields = partsAt(ctx.raw, path);
  const root = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<string | null>(null);
  // FR-101: after «Добавить поле» the focus goes to the name of the new field, once it is rendered.
  useEffect(() => {
    const id = pendingFocus.current;
    if (id === null) return;
    const input = Array.from(
      root.current?.querySelectorAll<HTMLInputElement>('[data-field-name]') ?? [],
    ).find((el) => el.dataset['fieldName'] === id);
    if (input === undefined) return;
    pendingFocus.current = null;
    input.focus();
  });
  const rows: DataTableRow[] = fields.map((f, i) => {
    const id = f['id'] as string;
    const at = (key: string): ContractPath => [...path, { id }, key];
    const name = str(f['name']);
    return {
      key: id,
      cells: {
        name: (
          <div className="flex flex-col gap-1">
            <DraftInput
              label={t('field.name')}
              hideLabel
              className="font-mono"
              data-field-name={id}
              value={name}
              onCommit={(text) => ctx.set(at('name'), text)}
            />
            <FieldWarnings path={at('name')} />
          </div>
        ),
        type: (
          <Select
            label={t('field.type')}
            hideLabel
            options={rawOptions(FIELD_TYPES)}
            value={str(f['type'])}
            onValueChange={(v) => ctx.set(at('type'), v)}
          />
        ),
        required: (
          <Switch
            size="sm"
            aria-label={t('field.required')}
            checked={f['required'] === true}
            onCheckedChange={(on) => ctx.set(at('required'), on ? true : undefined)}
          />
        ),
        description: (
          <DraftInput
            label={t('field.description')}
            hideLabel
            value={str(f['description'])}
            onCommit={(text) => ctx.set(at('description'), text)}
          />
        ),
        actions: (
          <div className="flex items-center gap-0.5">
            <MoveButtons
              index={i}
              total={fields.length}
              onMove={(to) => ctx.movePart(path, id, to)}
            />
            <IconButton
              icon="trash"
              size={24}
              aria-label={t('field.delete', { name })}
              onClick={() => ctx.removePart(path, id)}
            />
          </div>
        ),
      },
    };
  });
  return (
    <div ref={root} data-block={path.join('.')} className="flex flex-col gap-1">
      <h4 className="text-caption font-semibold text-muted">{label}</h4>
      {rows.length === 0 ? null : (
        <DataTable
          label={label}
          columns={[
            { key: 'name', header: t('field.name'), width: '24%' },
            { key: 'type', header: t('field.type'), width: '120px' },
            { key: 'required', header: t('field.required'), width: '64px' },
            { key: 'description', header: t('field.description') },
            { key: 'actions', header: t('field.actions'), headerHidden: true, width: '84px' },
          ]}
          rows={rows}
        />
      )}
      <div>
        <Button
          size="xs"
          variant="quiet"
          aria-label={`${t('field.add')}: ${label}`}
          onClick={() => {
            const id = newId(ID_PREFIX.part);
            pendingFocus.current = id;
            ctx.addPart(path, { id, name: '', type: FIELD_TYPES[0] });
          }}
        >
          <Icon name="plus" size="xs" />
          {t('field.add')}
        </Button>
      </div>
    </div>
  );
}

/** Повторяемые части (ответы, ошибки, ответные сообщения): карточки с рамкой, порядок, удаление, «Добавить» (ux.md §2.3, п. 5). */
export function PartCards({
  path,
  titleKey,
  deleteKey,
  addKey,
  make,
  children,
}: {
  path: ContractPath;
  titleKey: string;
  deleteKey: string;
  addKey: string;
  make: (existing: readonly Raw[]) => { id: string } & Raw;
  children: (part: Raw, at: (key: string) => ContractPath) => ReactNode;
}) {
  const ctx = useEdit();
  const { t } = ctx;
  const parts = partsAt(ctx.raw, path);
  return (
    <div data-parts={path.join('.')} className="flex flex-col gap-2">
      {parts.map((part, i) => {
        const id = part['id'] as string;
        return (
          <div
            key={id}
            role="group"
            aria-label={t(titleKey, { n: i + 1 })}
            className="flex flex-col gap-2 rounded-md border border-border p-2.5"
          >
            <div className="flex items-center gap-1">
              <span className="flex-1 text-caption font-semibold text-muted">
                {t(titleKey, { n: i + 1 })}
              </span>
              <MoveButtons
                index={i}
                total={parts.length}
                onMove={(to) => ctx.movePart(path, id, to)}
              />
              <IconButton
                icon="trash"
                size={24}
                aria-label={`${t(deleteKey)}: ${t(titleKey, { n: i + 1 })}`}
                onClick={() => ctx.removePart(path, id)}
              />
            </div>
            {children(part, (key) => [...path, { id }, key])}
          </div>
        );
      })}
      <div>
        <Button size="xs" variant="quiet" onClick={() => ctx.addPart(path, make(parts))}>
          <Icon name="plus" size="xs" />
          {t(addKey)}
        </Button>
      </div>
    </div>
  );
}

export const newPartId = (): string => newId(ID_PREFIX.part);

export { rawOptions };
