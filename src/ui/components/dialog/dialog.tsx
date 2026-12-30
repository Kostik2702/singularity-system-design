import * as RadixDialog from '@radix-ui/react-dialog';
import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import type {
  DialogFocus,
  DialogIds,
  DialogProps,
  DialogWindowParts,
} from '@/common/types/ui/components/dialog';
import { DOM_EVENT } from '@/common/constants/shared/dom-event';

/** A button inside the window that closes it is wrapped as `<DialogClose asChild>`. */
export const DialogClose = RadixDialog.Close;

// `break-words`, not `break-all`: ordinary words do not break. A tall window scrolls as a whole,
// and `shrink-0` keeps the column from shrinking its content instead.
const panelClass =
  'flex max-w-full flex-col gap-3 overflow-y-auto rounded-lg border border-border bg-panel p-4 break-words text-text *:shrink-0';

const sizeClass = { md: 'w-96', lg: 'w-150' } as const;

// The padding with an equal negative margin leaves room for the focus ring inside the scroll;
// `shrink!` beats `*:shrink-0` of the panel, `min-h` leaves room for one card
const scrollBodyClass = '-m-1 min-h-20 shrink! scroll-p-1 overflow-y-auto p-1';

/**
 * The trigger of the `Select` whose item has the focus. It points at the list through
 * `aria-controls` only while the list is open, so it is looked up at the moment the item is
 * focused.
 */
function selectTriggerOf(element: Element | null): Element | null {
  const listboxId = element?.closest('[role="listbox"]')?.id;

  if (!listboxId) {
    return null;
  }

  return (
    [...document.querySelectorAll('[aria-controls]')].find(
      (trigger) => trigger.getAttribute('aria-controls') === listboxId,
    ) ?? null
  );
}

export function Dialog(props: DialogProps) {
  const {
    open,
    defaultOpen,
    onOpenChange,
    trigger,
    isInline = false,
    size = 'md',
    isBodyScrollable = false,
  } = props;
  const panel = `${sizeClass[size]} ${panelClass} ${isBodyScrollable ? 'max-h-[calc(100%-60px)] scroll-p-1' : 'max-h-full'}`;
  const titleId = useId();
  const descriptionId = useId();
  const focus = useDialogFocus(Boolean(trigger));
  const ids: DialogIds = { titleId, descriptionId };
  const parts: DialogWindowParts = { panel, content: dialogContent(props, ids), ids };

  return (
    <RadixDialog.Root
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={onOpenChange}
      modal={!isInline}
    >
      {trigger ? <RadixDialog.Trigger asChild>{trigger}</RadixDialog.Trigger> : null}
      {isInline ? inlineWindow(props, parts) : portalWindow(props, parts, focus)}
    </RadixDialog.Root>
  );
}

function portalWindow(
  { description, 'data-testid': testId }: DialogProps,
  { panel, content }: DialogWindowParts,
  focus: DialogFocus,
): ReactNode {
  // Radix warns about a missing Description unless `aria-describedby` is set to `undefined`
  const noDescription = description ? {} : { 'aria-describedby': undefined };

  return (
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
  );
}

/** For a window without `Trigger`: the opener is remembered and gets the focus back. */
function useDialogFocus(hasTrigger: boolean): DialogFocus {
  const openerRef = useRef<Element | null>(null);
  // A window opened from a `Select` item opens with the list closed and the focus on `body`
  const selectTriggerRef = useRef<Element | null>(null);

  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      selectTriggerRef.current = selectTriggerOf(event.target as Element | null);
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
    // Without `Trigger` the `triggerRef` of Radix is empty and the focus would go to `body`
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
  { title, description, children, isBodyScrollable, actions }: DialogProps,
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
      {isBodyScrollable && children ? <div className={scrollBodyClass}>{children}</div> : children}
      {actions ? <div className="flex justify-end gap-2">{actions}</div> : null}
    </>
  );
}

// `Radix.Content` loops Tab and puts focus guards on `body` even with `modal={false}`, so the
// inline window is a plain `div` with the same role and labels. See docs/code/ui-components.md
function inlineWindow(
  { open, defaultOpen, description, 'data-testid': testId }: DialogProps,
  { panel, content, ids: { titleId, descriptionId } }: DialogWindowParts,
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
