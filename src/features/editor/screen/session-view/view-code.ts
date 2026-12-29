/**
 * One mark for the window, set once all of the code of the view has come: a later entry does not wait for the
 * promise of the load, or the browser draws one more frame of the sheet before the view changes. The entry sets
 * it, not `loadContractsView`: one more step in that chain changes the order of the messages about a failed load.
 */
let isViewCodeLoaded = false;

/** The code of the view: the editor's own part of it and the feature; both are one import away once loaded. */
function loadContractsView() {
  return Promise.all([
    import('@/features/editor/screen/contracts-branch'),
    import('@/features/contracts'),
    import('@/features/editor/screen/session-contracts'),
  ]);
}

/** Calls `show` with the code of the view in place: at once when it has come before, else after the load. */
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
