import { useId, type ComponentProps, type ReactNode } from 'react';
import { cx, fieldClass } from '../styles';

export type TextareaProps = Omit<ComponentProps<'textarea'>, 'children'> & {
  /** Подпись поля: рендерится настоящим <label for>. */
  label: ReactNode;
  /** Подпись остаётся в DOM как доступное имя, но скрыта с экрана (sr-only): для ячейки таблицы. */
  hideLabel?: boolean;
  /**
   * Высота по тексту, без ручки размера и внутренней прокрутки; минимум - одна строка в 32px. Только с управляемым
   * `value`: по нему строится копия. Классы шрифта из `className` копия не получает.
   */
  autoGrow?: boolean;
};

/**
 * Высоту задаёт невидимая копия текста (`::after` обёртки), поле лежит поверх неё: без `field-sizing`, которого нет в
 * WebKit старых macOS, и без чтения размеров. Типографика, отступы, рамка и переносы копии - как у самого поля; `w-0
 * min-w-full` не даёт копии раздвигать колонку таблицы, пробел в конце держит высоту пустой последней строки. Поле с
 * `overflow-hidden` отдаёт сетке нулевую ширину, поэтому `min-w-41`: 164px, собственная ширина однострочного поля, -
 * чтобы колонка таблицы в узком окне осталась прежней.
 * Само поле вынуто из потока, а на обёртке `contain: layout` - ради отклика: иначе набор пересчитывает таблицу и
 * дороже, чем в однострочном поле, на 3 мс. WebKit, не знающий `contain`, выглядит так же.
 */
const growBox =
  "relative grid min-w-41 text-body [contain:layout] after:invisible after:min-h-control-md after:w-0 after:min-w-full after:border after:border-transparent after:px-2 after:py-[calc((var(--spacing-control-md)-2px-var(--text-body)*var(--text-body--line-height))/2)] after:break-words after:whitespace-pre-wrap after:content-[attr(data-copy)_'_']";
/** Одна строка стоит по центру 32px, как в однострочном поле. */
const growField =
  'absolute inset-0 h-full w-full resize-none overflow-hidden py-[calc((var(--spacing-control-md)-2px-var(--text-body)*var(--text-body--line-height))/2)]';

/** Атрибуты data-preview-hover / data-preview-focus показывают состояния в галерее без мыши. */
export function Textarea({
  label,
  hideLabel = false,
  autoGrow = false,
  id,
  className,
  ...rest
}: TextareaProps) {
  const autoId = useId();
  const textareaId = id ?? autoId;
  const field = (
    <textarea
      rows={autoGrow ? 1 : 3}
      {...rest}
      id={textareaId}
      className={cx(
        'min-h-control-md',
        fieldClass,
        autoGrow ? growField : 'resize-y py-1',
        className,
      )}
    />
  );

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={textareaId} className={hideLabel ? 'sr-only' : 'text-caption text-muted'}>
        {label}
      </label>
      {autoGrow ? (
        // `\r\n` из файла поле показывает одним переносом, копия должна так же
        <div data-copy={String(rest.value ?? '').replace(/\r\n?/g, '\n')} className={growBox}>
          {field}
        </div>
      ) : (
        field
      )}
    </div>
  );
}
