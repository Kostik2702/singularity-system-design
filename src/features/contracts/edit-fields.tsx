import { useMemo } from 'react';
import type {
  AreaFieldProps,
  AreaFieldViewProps,
  FieldViewProps,
  PickFieldProps,
  PickFieldViewProps,
  SegFieldProps,
  SegFieldViewProps,
  TextFieldProps,
  TextFieldViewProps,
} from '../../common/types/features/contracts/edit-fields';
import { ID_PREFIX, newId } from '../../model';
import { Input } from '../../ui/components/input';
import { Notice } from '../../ui/components/notice';
import { SegmentedControl } from '../../ui/components/segmented';
import { Select } from '../../ui/components/select';
import { Textarea } from '../../ui/components/textarea';
import { useFieldText } from './draft-input';
import { useEditCommands, useEditSelect } from './edit-context';
import { getAt, isJsonText, pathKey, str } from './edit-support';
import { WarningNotices, memoByValue, noEnterRepeat, rawOptions, warningsAt } from './field-shared';

export { FieldBlock } from './field-block';
export { FieldWarnings } from './field-shared';
export { PartCards } from './part-cards';

const firstProps = (first: boolean): Partial<Record<'data-focus', string>> =>
  first ? { 'data-focus': 'field' } : {};

/**
 * Поля формы - оболочка и вид. Оболочка читает данные правки (они новые на каждое нажатие) и отдаёт виду значения;
 * вид под `memo` перерисовывается, только если изменилось его значение, предупреждение или команды.
 */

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
}: TextFieldViewProps) {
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
        onChange={(event) => {
          const text = event.target.value;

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

export function TextField({ path, label, mono, hideLabel, numeric, placeholder }: TextFieldProps) {
  const key = pathKey(path);
  const commands = useEditCommands();
  const view = useEditSelect((data) => {
    const at = getAt(data.raw, path);

    return {
      deferred: !numeric && data.queue !== null,
      value: inputText(at, numeric),
      first: key === data.firstKey,
      warnings: warningsAt(data.warnings, path),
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
}: AreaFieldViewProps) {
  const field = useFieldText(value, deferred, (text) => commands.set(path, text));

  return (
    <div className="flex flex-col gap-1">
      <Textarea
        label={label}
        value={field.value}
        className={mono ? 'font-mono' : undefined}
        {...(rows === undefined ? {} : { rows })}
        {...firstProps(first)}
        onChange={(event) => field.onChange(event.target.value)}
        onBlur={field.onBlur}
      />
      <WarningNotices warnings={warnings} t={commands.t} />
    </div>
  );
});

export function AreaField({ path, label, mono, rows }: AreaFieldProps) {
  const key = pathKey(path);
  const commands = useEditCommands();
  const view = useEditSelect((data) => ({
    deferred: data.queue !== null,
    value: str(getAt(data.raw, path)),
    first: key === data.firstKey,
    warnings: warningsAt(data.warnings, path),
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
export function ExampleField({ path, label }: Pick<FieldViewProps, 'path' | 'label'>) {
  const text = useEditSelect((data) => str(getAt(data.raw, path)));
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

const PickFieldView = memoByValue(function PickFieldView({
  path,
  label,
  options,
  hideLabel,
  value,
  first,
  warnings,
  commands,
}: PickFieldViewProps) {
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
        onValueChange={(next) => commands.set(path, next)}
      />
      <WarningNotices warnings={warnings} t={commands.t} />
    </div>
  );
});

export function PickField({ path, label, options, hideLabel }: PickFieldProps) {
  const key = pathKey(path);
  const commands = useEditCommands();
  const view = useEditSelect((data) => ({
    value: str(getAt(data.raw, path)),
    first: key === data.firstKey,
    warnings: warningsAt(data.warnings, path),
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
}: SegFieldViewProps) {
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
        onValueChange={(next) => commands.set(path, next)}
      />
    </div>
  );
});

export function SegField({ path, label, options }: SegFieldProps) {
  const key = pathKey(path);
  const commands = useEditCommands();
  const view = useEditSelect((data) => ({
    value: str(getAt(data.raw, path)),
    first: key === data.firstKey,
  }));

  return <SegFieldView path={path} label={label} options={options} commands={commands} {...view} />;
}

export const newPartId = (): string => newId(ID_PREFIX.part);

export { rawOptions };
