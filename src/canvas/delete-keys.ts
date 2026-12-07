/**
 * A modal window, or another overlay that covers the page (an open list of a select), is open.
 * The window itself is marked, and the overlay libraries hide the rest of the page from the
 * outside: the root of the page gets aria-hidden or inert while the focus lives in the overlay.
 * Read from the document at the moment of the key, not from where the focus is: a list is drawn
 * outside its window, and the focus may be on the page behind it.
 */
export function isOverlayOpen(doc: Document = document): boolean {
  return (
    doc.querySelector(
      '[role="dialog"], [aria-modal="true"], body > [aria-hidden="true"], body > [inert]',
    ) !== null
  );
}
