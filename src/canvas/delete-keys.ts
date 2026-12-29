/**
 * Overlay libraries mark the root of the page `aria-hidden` or `inert` while the focus is in an overlay. Read
 * the document, not the focus: an open list is drawn outside its window, the focus may be on the page behind.
 */
export function isOverlayOpen(doc: Document = document): boolean {
  return (
    doc.querySelector(
      '[role="dialog"], [aria-modal="true"], body > [aria-hidden="true"], body > [inert]',
    ) !== null
  );
}

/**
 * `inert` is a busy screen, `hidden` is the contracts view over the sheet. Read at the moment of the key:
 * the sheet is not drawn anew when the screen gets busy.
 */
export function isSheetUnavailable(sheet: Element | null): boolean {
  return sheet !== null && sheet.closest('[inert], [hidden]') !== null;
}
