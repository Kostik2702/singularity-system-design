/**
 * Hover and focus-visible are doubled by `data-preview-hover` / `data-preview-focus`, which the
 * gallery sets without a mouse or a keyboard.
 */
export const focusRing =
  'outline-accent outline-offset-1 focus-visible:outline-2 data-preview-focus:outline-2';

/** Shared by `Input` and `Textarea`; each sets its own height and padding. */
export const fieldClass =
  'rounded-md border border-control bg-field px-2 text-body text-text outline-accent outline-offset-1 placeholder:text-faint enabled:hover:border-edge focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-50 data-preview-hover:border-edge data-preview-focus:outline-2';

/** A 160px caption and the field; the caller adds the vertical alignment (`items-*`). */
export const labelledRowClass = 'grid grid-cols-[--spacing(40)_minmax(0,1fr)] gap-x-4';

export function joinClassNames(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(' ');
}
