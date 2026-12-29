import * as RadixDialog from '@radix-ui/react-dialog';
import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import type { DialogFocus, DialogIds, DialogProps } from '../../../common/types/ui/dialog';
import { DOM_EVENT } from '../../../common/constants/shared/dom-event';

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

export function Dialog(props: DialogProps) {
  const {
    open,
    defaultOpen,
    onOpenChange,
    trigger,
    description,
    inline = false,
    size = 'md',
    scrollBody = false,
    'data-testid': testId,
  } = props;
  const panel = `${sizeClass[size]} ${panelClass} ${scrollBody ? 'max-h-[calc(100%-60px)] scroll-p-1' : 'max-h-full'}`;
  const titleId = useId();
  const descriptionId = useId();
  const focus = useDialogFocus(Boolean(trigger));
  // Без описания Radix предупреждает об отсутствии Description; явный undefined это снимает.
  const noDescription = description ? {} : { 'aria-describedby': undefined };
  const ids: DialogIds = { titleId, descriptionId };
  const content = dialogContent(props, ids);

  return (
    <RadixDialog.Root
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={onOpenChange}
      modal={!inline}
    >
      {trigger ? <RadixDialog.Trigger asChild>{trigger}</RadixDialog.Trigger> : null}
      {inline ? (
        inlineWindow(props, panel, content, ids)
      ) : (
        <RadixDialog.Portal>
          <RadixDialog.Overlay className="fixed inset-0 z-40 bg-scrim/40" />
          <RadixDialog.Content
            {...noDescription}
            data-testid={testId}
            onOpenAutoFocus={focus.rememberOpener}
            onCloseAutoFocus={focus.returnToOpener}
            className={`fixed top-1/2 left-1/2 z-50 -translate-x-1/2 -translate-y-1/2 ${panel}`}
          >
            {content}
          </RadixDialog.Content>
        </RadixDialog.Portal>
      )}
    </RadixDialog.Root>
  );
}

/** Кнопка открытия окна без Trigger: запоминается при открытии и получает фокус обратно при закрытии. */
function useDialogFocus(hasTrigger: boolean): DialogFocus {
  const openerRef = useRef<Element | null>(null);
  // Окно из пункта Select открывается, когда список уже закрыт, а фокус — на body: триггер запоминается заранее.
  const selectTriggerRef = useRef<Element | null>(null);

  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      selectTriggerRef.current = selectTriggerOf(e.target as Element | null);
    };

    document.addEventListener(DOM_EVENT.focusin, onFocusIn);

    return () => document.removeEventListener(DOM_EVENT.focusin, onFocusIn);
  }, []);

  return {
    rememberOpener: () => {
      const active = document.activeElement;
      const tracked = selectTriggerRef.current;

      selectTriggerRef.current = null;
      openerRef.current =
        selectTriggerOf(active) ?? (active === document.body ? tracked : null) ?? active;
    },
    // Без Trigger Radix возвращать фокус некуда (его triggerRef пуст) и фокус уходит на body.
    returnToOpener: (event) => {
      if (hasTrigger) {
        return;
      }

      event.preventDefault();
      const opener = openerRef.current;

      openerRef.current = null;

      if (opener instanceof HTMLElement && opener.isConnected) {
        opener.focus();
      }
    },
  };
}

function dialogContent(
  { title, description, children, scrollBody, actions }: DialogProps,
  { titleId, descriptionId }: DialogIds,
): ReactNode {
  return (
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
}

// Radix.Content всегда оборачивает содержимое в FocusScope с loop (Tab по кругу) и ставит
// защитные элементы фокуса по краям body, даже при modal=false. Поэтому inline рисуется
// обычным div с теми же ролью и подписями.
function inlineWindow(
  { open, defaultOpen, description, 'data-testid': testId }: DialogProps,
  panel: string,
  content: ReactNode,
  { titleId, descriptionId }: DialogIds,
): ReactNode {
  if (!(open ?? defaultOpen)) {
    return null;
  }

  return (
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
