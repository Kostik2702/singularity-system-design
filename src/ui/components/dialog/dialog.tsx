import * as RadixDialog from '@radix-ui/react-dialog';
import { useEffect, useId, useRef } from 'react';
import type { ReactElement, ReactNode } from 'react';

export type DialogProps = {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Открывающий элемент (кнопка): после закрытия фокус возвращается на него. */
  trigger?: ReactElement;
  title: ReactNode;
  description?: ReactNode;
  /** Тело окна. */
  children?: ReactNode;
  /**
   * Длинный список: прокручивается только тело, заголовок и кнопки на месте, окно не встаёт вплотную
   * к краям экрана. В низком окне, где телу не остаётся места, прокручивается всё окно.
   * Тело короче 80 px этим признаком не помечают: под ним осталось бы пустое место.
   */
  scrollBody?: boolean;
  /** Кнопки внизу справа; закрывающая кнопка оборачивается в DialogClose. */
  actions?: ReactNode;
  /**
   * Только для галереи: окно рисуется на месте, без портала, затемнения и ловушки фокуса.
   * Показано, пока open (или defaultOpen) истинно; Esc и фокус Radix не обрабатывает.
   */
  inline?: boolean;
  /** Ширина окна: md — 384px (по умолчанию), lg — 600px; на узком экране окно сужается до экрана. */
  size?: 'md' | 'lg';
  /** Маркер для тестов: попадает на саму панель окна. */
  'data-testid'?: string;
};

/** Кнопку внутри окна, которая его закрывает, оборачивают так: <DialogClose asChild>. */
export const DialogClose = RadixDialog.Close;

// Слово шире окна переносится (break-words, не break-all: обычные слова не рвутся). Окно выше экрана
// прокручивается целиком; shrink-0 не даёт колонке вместо этого сжимать своё содержимое.
const panelClass =
  'flex max-w-full flex-col gap-3 overflow-y-auto rounded-lg border border-border bg-panel p-4 break-words text-text *:shrink-0';

const sizeClass = { md: 'w-96', lg: 'w-150' } as const;

// Отступ с таким же отрицательным полем - место под рамку фокуса внутри прокрутки без сдвига содержимого.
// shrink! перебивает *:shrink-0 панели; min-h оставляет место на одну карточку.
const scrollBodyClass = '-m-1 min-h-20 shrink! scroll-p-1 overflow-y-auto p-1';

/**
 * Триггер списка (Radix Select), если фокус стоит на его пункте. Триггер ссылается на список через
 * aria-controls, но только пока список открыт, поэтому искать его надо в момент фокуса на пункте.
 */
function selectTriggerOf(el: Element | null): Element | null {
  const listboxId = el?.closest('[role="listbox"]')?.id;

  if (!listboxId) {
    return null;
  }

  return (
    [...document.querySelectorAll('[aria-controls]')].find(
      (t) => t.getAttribute('aria-controls') === listboxId,
    ) ?? null
  );
}

export function Dialog({
  open,
  defaultOpen,
  onOpenChange,
  trigger,
  title,
  description,
  children,
  scrollBody = false,
  actions,
  inline = false,
  size = 'md',
  'data-testid': testId,
}: DialogProps) {
  const panel = `${sizeClass[size]} ${panelClass} ${scrollBody ? 'max-h-[calc(100%-60px)] scroll-p-1' : 'max-h-full'}`;
  const titleId = useId();
  const descriptionId = useId();
  const openerRef = useRef<Element | null>(null);
  // Окно из пункта Select открывается, когда список уже закрыт, а фокус — на body: триггер запоминается заранее.
  const selectTriggerRef = useRef<Element | null>(null);

  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      selectTriggerRef.current = selectTriggerOf(e.target as Element | null);
    };

    document.addEventListener('focusin', onFocusIn);

    return () => document.removeEventListener('focusin', onFocusIn);
  }, []);
  // Без описания Radix предупреждает об отсутствии Description; явный undefined это снимает.
  const noDescription = description ? {} : { 'aria-describedby': undefined };
  const content = (
    <>
      <RadixDialog.Title id={titleId} className="text-title text-text">
        {title}
      </RadixDialog.Title>
      {description ? (
        <RadixDialog.Description id={descriptionId} className="text-body text-muted">
          {description}
        </RadixDialog.Description>
      ) : null}
      {scrollBody && children ? <div className={scrollBodyClass}>{children}</div> : children}
      {actions ? <div className="flex justify-end gap-2">{actions}</div> : null}
    </>
  );

  // Radix.Content всегда оборачивает содержимое в FocusScope с loop (Tab по кругу) и ставит
  // защитные элементы фокуса по краям body, даже при modal=false. Поэтому inline рисуется
  // обычным div с теми же ролью и подписями.
  let inlineWindow: ReactNode = null;

  if (inline && (open ?? defaultOpen)) {
    inlineWindow = (
      <div
        role="dialog"
        data-testid={testId}
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        className={`relative ${panel}`}
      >
        {content}
      </div>
    );
  }

  return (
    <RadixDialog.Root
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={onOpenChange}
      modal={!inline}
    >
      {trigger ? <RadixDialog.Trigger asChild>{trigger}</RadixDialog.Trigger> : null}
      {inline ? (
        inlineWindow
      ) : (
        <RadixDialog.Portal>
          <RadixDialog.Overlay className="fixed inset-0 z-40 bg-scrim/40" />
          <RadixDialog.Content
            {...noDescription}
            data-testid={testId}
            // Без Trigger Radix возвращать фокус некуда (его triggerRef пуст) и фокус уходит на body.
            onOpenAutoFocus={() => {
              const active = document.activeElement;
              const tracked = selectTriggerRef.current;

              selectTriggerRef.current = null;
              openerRef.current =
                selectTriggerOf(active) ?? (active === document.body ? tracked : null) ?? active;
            }}
            onCloseAutoFocus={(event) => {
              if (trigger) {
                return;
              }

              event.preventDefault();
              const opener = openerRef.current;

              openerRef.current = null;

              if (opener instanceof HTMLElement && opener.isConnected) {
                opener.focus();
              }
            }}
            className={`fixed top-1/2 left-1/2 z-50 -translate-x-1/2 -translate-y-1/2 ${panel}`}
          >
            {content}
          </RadixDialog.Content>
        </RadixDialog.Portal>
      )}
    </RadixDialog.Root>
  );
}
