/** A closing window gives the focus back after the first tick: `run` comes after that. */
export function afterTwoTicks(run: () => void) {
  setTimeout(() => {
    setTimeout(run, 0);
  }, 0);
}
