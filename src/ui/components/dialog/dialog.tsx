import * as RadixDialog from '@radix-ui/react-dialog';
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
  /** Только для галереи: окно рисуется на месте, без портала, затемнения и ловушки фокуса. */
  inline?: boolean;
};

/** Кнопку внутри окна, которая его закрывает, оборачивают так: <DialogClose asChild>. */
export const DialogClose = RadixDialog.Close;

const panelClass =
  'flex w-96 max-w-full flex-col gap-3 rounded-lg border border-border bg-panel p-4 text-text';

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
}: DialogProps) {
  // Без описания Radix предупреждает об отсутствии Description; явный undefined это снимает.
  const noDescription = description ? {} : { 'aria-describedby': undefined };
  const content = (
    <>
      <RadixDialog.Title className="text-title text-text">{title}</RadixDialog.Title>
      {description ? (
        <RadixDialog.Description className="text-body text-muted">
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
        <RadixDialog.Content
          {...noDescription}
          onOpenAutoFocus={(event) => event.preventDefault()}
          className={`relative ${panelClass}`}
        >
          {content}
        </RadixDialog.Content>
      ) : (
        <RadixDialog.Portal>
          <RadixDialog.Overlay className="fixed inset-0 z-40 bg-canvas/70" />
          <RadixDialog.Content
            {...noDescription}
            className={`fixed top-1/2 left-1/2 z-50 -translate-x-1/2 -translate-y-1/2 ${panelClass}`}
          >
            {content}
          </RadixDialog.Content>
        </RadixDialog.Portal>
      )}
    </RadixDialog.Root>
  );
}
