import * as RadixDialog from '@radix-ui/react-dialog';
import { useId, useRef } from 'react';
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

const panelClass =
  'flex max-w-full flex-col gap-3 rounded-lg border border-border bg-panel p-4 text-text';

const sizeClass = { md: 'w-96', lg: 'w-150' } as const;

export function Dialog({
  open,
  defaultOpen,
  onOpenChange,
  trigger,
  title,
  description,
  children,
  actions,
  inline = false,
  size = 'md',
  'data-testid': testId,
}: DialogProps) {
  const panel = `${sizeClass[size]} ${panelClass}`;
  const titleId = useId();
  const descriptionId = useId();
  const openerRef = useRef<Element | null>(null);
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
      {children}
      {actions ? <div className="flex justify-end gap-2">{actions}</div> : null}
    </>
  );

  return (
    <RadixDialog.Root
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={onOpenChange}
      modal={!inline}
    >
      {trigger ? <RadixDialog.Trigger asChild>{trigger}</RadixDialog.Trigger> : null}
      {inline ? (
        // Radix.Content всегда оборачивает содержимое в FocusScope с loop (Tab по кругу) и ставит
        // защитные элементы фокуса по краям body, даже при modal=false. Поэтому inline рисуется
        // обычным div с теми же ролью и подписями.
        (open ?? defaultOpen) ? (
          <div
            role="dialog"
            data-testid={testId}
            aria-labelledby={titleId}
            aria-describedby={description ? descriptionId : undefined}
            className={`relative ${panel}`}
          >
            {content}
          </div>
        ) : null
      ) : (
        <RadixDialog.Portal>
          <RadixDialog.Overlay className="fixed inset-0 z-40 bg-canvas/70" />
          <RadixDialog.Content
            {...noDescription}
            data-testid={testId}
            // Без Trigger Radix возвращать фокус некуда (его triggerRef пуст) и фокус уходит на body.
            onOpenAutoFocus={() => {
              openerRef.current = document.activeElement;
            }}
            onCloseAutoFocus={(event) => {
              if (trigger) return;
              event.preventDefault();
              const opener = openerRef.current;
              openerRef.current = null;
              if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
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
