/**
 * Lets a later entry skip the promise of the load, which costs one more frame of the sheet. The
 * entry sets it: one more step in `loadContractsView` would reorder the failed load messages.
 */
let isViewCodeLoaded = false;

function loadContractsView() {
  return Promise.all([
    import('@/features/editor/screen/contracts-branch'),
    import('@/features/contracts'),
    import('@/features/editor/screen/session-contracts'),
  ]);
}

/** Calls `show` at once when the code has come before. */
export function withViewCode(show: () => void, fail: () => void) {
  if (isViewCodeLoaded) {
    show();

    return;
  }

  loadContractsView().then(() => {
    isViewCodeLoaded = true;
    show();
  }, fail);
}
