import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type FunctionComponent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { FIELD_TYPES, ID_PREFIX, newId, type ContractPath } from '../../model';
import { partAddresses, partKeys, partStep, type PartAddress } from '../../model/contracts';
import type { ContractWarning } from '../../model/contracts/forms';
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
import { warningText } from './detail-model';
import { registerDraftFlusher } from './draft-flush';
import { useEditCommands, useEditGet, useEditSelect, type EditCommandsCtx } from './edit-context';
import { getAt, isJsonText, partsAt, pathKey, str, type Raw } from './edit-support';
import { removeAndFocus } from './focus';
import { sameValue } from './same-value';
import type { T } from './use-t';

/**
 * `memo` с равенством по значению: пути, предупреждения и строки блока строятся заново на каждую отрисовку
 * родителя (разбор модели даёт новые объекты), а содержимое у них прежнее. Функции и команды - по ссылке.
 */
function memoByValue<P extends object>(Component: FunctionComponent<P>) {
  return memo(Component, sameValue);
}

const NO_WARNINGS: readonly ContractWarning[] = [];

const warningsAt = (warnings: readonly ContractWarning[], path: ContractPath) => {
  if (warnings.length === 0) {
    return NO_WARNINGS;
  }

  const key = pathKey(path);

  return warnings.filter((w) => pathKey(w.path as ContractPath) === key);
};

function WarningNotices({ warnings, t }: { warnings: readonly ContractWarning[]; t: T }) {
  if (warnings.length === 0) {
    return null;
  }

  return (
    <>
      {warnings.map((w, i) => (
        <Notice key={`${w.code}-${i}`} view="inline" tone="warning">
          {warningText(w, t)}
        </Notice>
      ))}
    </>
  );
}

/** Проверки модели под своим полем: предупреждения, ничего не блокируют (FR-34, ОВ-16). */
export function FieldWarnings({ path }: { path: ContractPath }): ReactNode {
  const warnings = useEditSelect((d) => warningsAt(d.warnings, path));
  const { t } = useEditCommands();

  return <WarningNotices warnings={warnings} t={t} />;
}

interface TextDraft {
  draft: string;
  value: string;
  deferred: boolean;
  commit: (text: string) => void;
}

function flushTextDraft(ref: { current: TextDraft }): void {
  const now = ref.current;

  if (!now.deferred || now.draft === now.value) {
    return;
  }

  now.commit(now.draft);
}

/**
 * Черновики смонтированных полей. «Удалить», «Выше», «Ниже» до своей команды зовут `settleDrafts`: набранное уходит в
 * свою строку, пока поле ещё стоит на ней, и поле его забывает. После сдвига списка то же поле может показать соседа с
 * тем же значением: черновик остался бы на экране и ушёл бы в соседа или в удалённую строку.
 */
const draftSettlers = new Set<() => void>();

function settleDrafts(): void {
  for (const settle of [...draftSettlers]) {
    settle();
  }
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
    const settle = () => {
      const now = latest.current;

      if (!now.deferred || now.draft === now.value) {
        return;
      }

      latest.current = { ...now, draft: now.value };
      setDraft(now.value);
      now.commit(now.draft);
    };

    const unregister = registerDraftFlusher(flush);

    draftSettlers.add(settle);

    return () => {
      unregister();
      draftSettlers.delete(settle);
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
  deferred,
  onCommit,
  ...rest
}: Omit<ComponentProps<typeof Input>, 'value' | 'onChange' | 'onBlur'> & {
  value: string;
  deferred: boolean;
  onCommit: (text: string) => void;
}) {
  const text = useFieldText(value, deferred, onCommit);

  return (
    <Input
      {...rest}
      value={text.value}
      onChange={(e) => text.onChange(e.target.value)}
      onBlur={text.onBlur}
    />
  );
}

const firstProps = (first: boolean): { 'data-focus'?: string } =>
  first ? { 'data-focus': 'field' } : {};

/**
 * Поля формы - оболочка и вид. Оболочка читает данные правки (они новые на каждое нажатие) и отдаёт виду значения;
 * вид под `memo` перерисовывается, только если изменилось его значение, предупреждение или команды.
 */
interface FieldViewProps {
  path: ContractPath;
  label: string;
  value: string;
  first: boolean;
  warnings: readonly ContractWarning[];
  commands: EditCommandsCtx;
}

const TextFieldView = memoByValue(function TextFieldView({
  path,
  label,
  mono,
  hideLabel,
  numeric,
  deferred,
  placeholder,
  value,
  first,
  warnings,
  commands,
}: FieldViewProps & {
  mono: boolean | undefined;
  hideLabel: boolean | undefined;
  numeric: boolean | undefined;
  deferred: boolean;
  placeholder: string | undefined;
}) {
  const field = useFieldText(value, deferred, (text) => commands.set(path, text));

  return (
    <div className="flex flex-col gap-1">
      <Input
        label={label}
        hideLabel={hideLabel}
        value={field.value}
        placeholder={placeholder}
        className={mono ? 'font-mono' : undefined}
        {...(numeric ? { inputMode: 'numeric' as const } : {})}
        {...firstProps(first)}
        onChange={(e) => {
          const text = e.target.value;

          if (!numeric) {
            return field.onChange(text);
          }

          const digits = text.replace(/\D/g, '');

          commands.set(path, digits === '' ? undefined : Number(digits));
        }}
        onBlur={field.onBlur}
      />
      <WarningNotices warnings={warnings} t={commands.t} />
    </div>
  );
});

/** Что стоит в поле: у числового только число, у остальных - строка значения. */
function inputText(raw: unknown, numeric: boolean | undefined): string {
  if (!numeric) {
    return str(raw);
  }

  return typeof raw === 'number' ? String(raw) : '';
}

export function TextField({
  path,
  label,
  mono,
  hideLabel,
  numeric,
  placeholder,
}: {
  path: ContractPath;
  label: string;
  mono?: boolean;
  hideLabel?: boolean;
  numeric?: boolean;
  /** Образец в пустом поле; значением не становится. */
  placeholder?: string;
}) {
  const key = pathKey(path);
  const commands = useEditCommands();
  const view = useEditSelect((d) => {
    const at = getAt(d.raw, path);

    return {
      deferred: !numeric && d.queue !== null,
      value: inputText(at, numeric),
      first: key === d.firstKey,
      warnings: warningsAt(d.warnings, path),
    };
  });

  return (
    <TextFieldView
      path={path}
      label={label}
      mono={mono}
      hideLabel={hideLabel}
      numeric={numeric}
      placeholder={placeholder}
      commands={commands}
      {...view}
    />
  );
}

const AreaFieldView = memoByValue(function AreaFieldView({
  path,
  label,
  mono,
  rows,
  deferred,
  value,
  first,
  warnings,
  commands,
}: FieldViewProps & {
  mono: boolean | undefined;
  rows: number | undefined;
  deferred: boolean;
}) {
  const field = useFieldText(value, deferred, (text) => commands.set(path, text));

  return (
    <div className="flex flex-col gap-1">
      <Textarea
        label={label}
        value={field.value}
        className={mono ? 'font-mono' : undefined}
        {...(rows === undefined ? {} : { rows })}
        {...firstProps(first)}
        onChange={(e) => field.onChange(e.target.value)}
        onBlur={field.onBlur}
      />
      <WarningNotices warnings={warnings} t={commands.t} />
    </div>
  );
});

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
  const key = pathKey(path);
  const commands = useEditCommands();
  const view = useEditSelect((d) => ({
    deferred: d.queue !== null,
    value: str(getAt(d.raw, path)),
    first: key === d.firstKey,
    warnings: warningsAt(d.warnings, path),
  }));

  return (
    <AreaFieldView
      path={path}
      label={label}
      mono={mono}
      rows={rows}
      commands={commands}
      {...view}
    />
  );
}

/** Пример: текст как введён; предупреждение «пример - не JSON» не блокирует (FR-16). */
export function ExampleField({ path, label }: { path: ContractPath; label: string }) {
  const text = useEditSelect((d) => str(getAt(d.raw, path)));
  const { t } = useEditCommands();
  const notJson = useMemo(() => text.trim() !== '' && !isJsonText(text), [text]);

  return (
    <div className="flex flex-col gap-1">
      <AreaField path={path} label={label} mono rows={4} />
      {notJson ? (
        <Notice view="inline" tone="warning">
          {t('warn.notJson')}
        </Notice>
      ) : null}
    </div>
  );
}

type Options = readonly { value: string; label: string }[];

const PickFieldView = memoByValue(function PickFieldView({
  path,
  label,
  options,
  hideLabel,
  value,
  first,
  warnings,
  commands,
}: FieldViewProps & { options: Options; hideLabel: boolean | undefined }) {
  return (
    <div className="flex flex-col gap-1">
      <Select
        label={label}
        hideLabel={hideLabel}
        options={[...options]}
        value={value}
        {...firstProps(first)}
        // фокус приходит на список и после «Удалить» (SSD-808): зажатый Enter не должен его раскрывать
        onKeyDown={noEnterRepeat}
        onValueChange={(v) => commands.set(path, v)}
      />
      <WarningNotices warnings={warnings} t={commands.t} />
    </div>
  );
});

export function PickField({
  path,
  label,
  options,
  hideLabel,
}: {
  path: ContractPath;
  label: string;
  options: Options;
  hideLabel?: boolean;
}) {
  const key = pathKey(path);
  const commands = useEditCommands();
  const view = useEditSelect((d) => ({
    value: str(getAt(d.raw, path)),
    first: key === d.firstKey,
    warnings: warningsAt(d.warnings, path),
  }));

  return (
    <PickFieldView
      path={path}
      label={label}
      options={options}
      hideLabel={hideLabel}
      commands={commands}
      {...view}
    />
  );
}

const SegFieldView = memoByValue(function SegFieldView({
  path,
  label,
  options,
  value,
  first,
  commands,
}: Omit<FieldViewProps, 'warnings'> & { options: Options }) {
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-1">
      <span aria-hidden="true" className="text-caption text-muted">
        {label}
      </span>
      <SegmentedControl
        aria-label={label}
        options={[...options]}
        value={value}
        {...firstProps(first)}
        onValueChange={(v) => commands.set(path, v)}
      />
    </div>
  );
});

export function SegField({
  path,
  label,
  options,
}: {
  path: ContractPath;
  label: string;
  options: Options;
}) {
  const key = pathKey(path);
  const commands = useEditCommands();
  const view = useEditSelect((d) => ({
    value: str(getAt(d.raw, path)),
    first: key === d.firstKey,
  }));

  return <SegFieldView path={path} label={label} options={options} commands={commands} {...view} />;
}

const rawOptions = (values: readonly string[]) => values.map((v) => ({ value: v, label: v }));

/**
 * Части списка по пути с адресом (`at`, part-step.ts) и ключом строки; повторы id считаются одним проходом по списку.
 * Контракт формы читается по своей схеме, так что `partsAt` ничего не выбрасывает и место в нём равно месту в списке.
 */
function partRows(root: unknown, path: ContractPath) {
  const parts = partsAt(root, path);
  const ids = parts.map((part) => part['id'] as string);
  const addresses = partAddresses(ids);
  const keys = partKeys(ids);

  return parts.map((part, i) => ({ part, at: addresses[i]!, key: keys[i]! }));
}

function removeRow(
  commands: EditCommandsCtx,
  path: ContractPath,
  at: PartAddress,
  place: number,
  button: Element,
): void {
  settleDrafts();
  removeAndFocus(button, place, () => commands.removePart(path, at));
}

function moveRow(commands: EditCommandsCtx, path: ContractPath, at: PartAddress, to: number): void {
  settleDrafts();
  commands.movePart(path, at, to);
}

/**
 * Зажатый Enter нажимает кнопку на каждом автоповторе. Кнопка «Удалить» может пережить удаление (следующая часть с тем
 * же id занимает ключ строки), поэтому автоповтор на ней ничего не делает: одно нажатие - не больше одной строки. То же
 * у «Добавить»: после удаления последней части фокус переходит на неё (SSD-808).
 */
function noEnterRepeat(event: KeyboardEvent): void {
  if (event.repeat && event.key === 'Enter') {
    event.preventDefault();
  }
}

/**
 * Кнопки порядка части: вверх, вниз (FR-40, Should). На краю не `disabled`, а `aria-disabled`: часть, дошедшая до
 * края, оставляет фокус на своей кнопке (SSD-808, G-5).
 */
function MoveButtons({
  index,
  total,
  t,
  onMove,
}: {
  index: number;
  total: number;
  t: T;
  onMove: (to: number) => void;
}) {
  return (
    <>
      <IconButton
        icon="chevron-down"
        size={24}
        aria-label={t('moveUp')}
        className="rotate-180"
        aria-disabled={index <= 0 || undefined}
        onClick={() => {
          if (index > 0) {
            onMove(index - 1);
          }
        }}
      />
      <IconButton
        icon="chevron-down"
        size={24}
        aria-label={t('moveDown')}
        aria-disabled={index >= total - 1 || undefined}
        onClick={() => {
          if (index < total - 1) {
            onMove(index + 1);
          }
        }}
      />
    </>
  );
}

interface FieldRowData {
  at: PartAddress;
  key: string;
  name: string;
  type: string;
  required: boolean;
  description: string;
}

/** Ячейки строки блока полей: каждая под `memo`, так что набор в одной строке не трогает остальные (NFR-06). */
interface CellProps {
  path: ContractPath;
  at: PartAddress;
  commands: EditCommandsCtx;
}
const cellPath = (path: ContractPath, at: PartAddress, key: string): ContractPath => [
  ...path,
  partStep(at),
  key,
];

const NameCell = memoByValue(function NameCell({
  path,
  at,
  name,
  deferred,
  warnings,
  commands,
}: CellProps & { name: string; deferred: boolean; warnings: readonly ContractWarning[] }) {
  const { t } = commands;

  return (
    <div className="flex flex-col gap-1">
      <DraftInput
        label={t('field.name')}
        hideLabel
        className="font-mono"
        data-field-name={at}
        value={name}
        deferred={deferred}
        onCommit={(text) => commands.set(cellPath(path, at, 'name'), text)}
      />
      <WarningNotices warnings={warnings} t={t} />
    </div>
  );
});

const TypeCell = memoByValue(function TypeCell({
  path,
  at,
  type,
  commands,
}: CellProps & { type: string }) {
  return (
    <Select
      label={commands.t('field.type')}
      hideLabel
      options={rawOptions(FIELD_TYPES)}
      value={type}
      onValueChange={(v) => commands.set(cellPath(path, at, 'type'), v)}
    />
  );
});

const RequiredCell = memoByValue(function RequiredCell({
  path,
  at,
  required,
  commands,
}: CellProps & { required: boolean }) {
  return (
    <Switch
      size="sm"
      aria-label={commands.t('field.required')}
      className="my-2 align-top"
      checked={required}
      onCheckedChange={(on) => commands.set(cellPath(path, at, 'required'), on ? true : undefined)}
    />
  );
});

const DescriptionCell = memoByValue(function DescriptionCell({
  path,
  at,
  description,
  deferred,
  commands,
}: CellProps & { description: string; deferred: boolean }) {
  const text = useFieldText(description, deferred, (next) =>
    commands.set(cellPath(path, at, 'description'), next),
  );

  return (
    <Textarea
      label={commands.t('field.description')}
      hideLabel
      autoGrow
      value={text.value}
      onChange={(e) => text.onChange(e.target.value)}
      onBlur={text.onBlur}
    />
  );
});

const ActionsCell = memoByValue(function ActionsCell({
  path,
  at,
  name,
  index,
  total,
  commands,
}: CellProps & { name: string; index: number; total: number }) {
  const { t } = commands;

  return (
    <div className="flex h-8 items-center gap-0.5">
      <MoveButtons
        index={index}
        total={total}
        t={t}
        onMove={(to) => moveRow(commands, path, at, to)}
      />
      <IconButton
        icon="trash"
        size={24}
        aria-label={t('field.delete', { name })}
        onKeyDown={noEnterRepeat}
        onClick={(e) => removeRow(commands, path, at, index, e.currentTarget)}
      />
    </div>
  );
});

const FieldBlockView = memoByValue(function FieldBlockView({
  path: blockPath,
  label,
  fields,
  deferred,
  warnings,
  commands,
}: {
  path: ContractPath;
  label: string;
  fields: readonly FieldRowData[];
  deferred: boolean;
  warnings: readonly ContractWarning[];
  commands: EditCommandsCtx;
}) {
  const { t } = commands;
  // путь приходит новым массивом на каждую отрисовку родителя: ячейкам отдаём один и тот же, пока он тот же по значению
  const pathJson = pathKey(blockPath);
  const path = useMemo(() => JSON.parse(pathJson) as ContractPath, [pathJson]);
  const root = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<string | null>(null);

  // FR-101: after «Добавить поле» the focus goes to the name of the new field, once it is rendered.
  useEffect(() => {
    const id = pendingFocus.current;

    if (id === null) {
      return;
    }

    const input = Array.from(
      root.current?.querySelectorAll<HTMLInputElement>('[data-field-name]') ?? [],
    ).find((el) => el.dataset['fieldName'] === id);

    if (input === undefined) {
      return;
    }

    pendingFocus.current = null;
    input.focus();
  });
  // Ячейки строки остаются теми же элементами, пока её входы те же по значению: таблица пропускает такую строку целиком.
  const kept = useRef(new Map<string, { inputs: unknown[]; cells: DataTableRow['cells'] }>());
  const nextKept = new Map<string, { inputs: unknown[]; cells: DataTableRow['cells'] }>();
  const rows: DataTableRow[] = fields.map((f, i) => {
    const nameWarnings = warningsAt(warnings, cellPath(path, f.at, 'name'));
    const inputs = [f, i, fields.length, deferred, nameWarnings, path, commands];
    const hit = kept.current.get(f.key);
    const cells =
      hit !== undefined && sameValue(hit.inputs, inputs)
        ? hit.cells
        : {
            name: (
              <NameCell
                path={path}
                at={f.at}
                name={f.name}
                deferred={deferred}
                warnings={nameWarnings}
                commands={commands}
              />
            ),
            type: <TypeCell path={path} at={f.at} type={f.type} commands={commands} />,
            required: (
              <RequiredCell path={path} at={f.at} required={f.required} commands={commands} />
            ),
            description: (
              <DescriptionCell
                path={path}
                at={f.at}
                description={f.description}
                deferred={deferred}
                commands={commands}
              />
            ),
            actions: (
              <ActionsCell
                path={path}
                at={f.at}
                name={f.name}
                index={i}
                total={fields.length}
                commands={commands}
              />
            ),
          };

    nextKept.set(f.key, { inputs, cells });

    return { key: f.key, cells };
  });

  kept.current = nextKept;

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
          data-add
          onKeyDown={noEnterRepeat}
          onClick={() => {
            const id = newId(ID_PREFIX.part);

            pendingFocus.current = id;
            commands.addPart(path, { id, name: '', type: FIELD_TYPES[0] });
          }}
        >
          <Icon name="plus" size="xs" />
          {t('field.add')}
        </Button>
      </div>
    </div>
  );
});

/** Блок полей: таблица правки с подписями колонок, скрытыми у ячеек, и «Добавить поле» (ux.md §2.3, п. 4). */
export function FieldBlock({ path, label }: { path: ContractPath; label: string }) {
  const own = pathKey(path).slice(0, -1);
  const commands = useEditCommands();
  const view = useEditSelect((d) => ({
    fields: partRows(d.raw, path).map(({ part: f, at, key }): FieldRowData => ({
      at,
      key,
      name: str(f['name']),
      type: str(f['type']),
      required: f['required'] === true,
      description: str(f['description']),
    })),
    deferred: d.queue !== null,
    warnings:
      d.warnings.length === 0
        ? NO_WARNINGS
        : d.warnings.filter((w) => pathKey(w.path as ContractPath).startsWith(own)),
  }));

  return <FieldBlockView path={path} label={label} commands={commands} {...view} />;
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
  children: (at: (key: string) => ContractPath) => ReactNode;
}) {
  // карточки зависят только от состава списка: набор в поле части карточки не трогает
  const cards = useEditSelect((d) => partRows(d.raw, path).map(({ at, key }) => ({ at, key })));
  const current = useEditGet();
  const commands = useEditCommands();
  const { t } = commands;

  return (
    <div data-parts={path.join('.')} className="flex flex-col gap-2">
      {cards.map(({ at, key: cardKey }, i) => (
        <div
          key={cardKey}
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
              total={cards.length}
              t={t}
              onMove={(to) => moveRow(commands, path, at, to)}
            />
            <IconButton
              icon="trash"
              size={24}
              aria-label={`${t(deleteKey)}: ${t(titleKey, { n: i + 1 })}`}
              onKeyDown={noEnterRepeat}
              onClick={(e) => removeRow(commands, path, at, i, e.currentTarget)}
            />
          </div>
          {children((key) => [...path, partStep(at), key])}
        </div>
      ))}
      <div>
        <Button
          size="xs"
          variant="quiet"
          data-add
          onKeyDown={noEnterRepeat}
          onClick={() => commands.addPart(path, make(partsAt(current().raw, path)))}
        >
          <Icon name="plus" size="xs" />
          {t(addKey)}
        </Button>
      </div>
    </div>
  );
}

export const newPartId = (): string => newId(ID_PREFIX.part);

export { rawOptions };
