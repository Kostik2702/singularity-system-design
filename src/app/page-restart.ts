import { isTauri } from './platform';

// Holds the folder of the open project. It outlives a crashed page of the same window and goes
// with the window, so a record found at startup means the previous page died with a project open.
export const OPEN_PROJECT_KEY = 'ssd.open-project.v1';

// The built app only: elsewhere a plain reload would look like a crash.
function isWatched() {
  return isTauri() && !import.meta.env.DEV;
}

export function rememberOpenProject(dir: string): void {
  if (!isWatched()) {
    return;
  }

  try {
    window.sessionStorage.setItem(OPEN_PROJECT_KEY, dir);
  } catch {
    // Without the record the app works as before, only the message is lost.
  }
}

export function forgetOpenProject(): void {
  if (!isWatched()) {
    return;
  }

  try {
    window.sessionStorage.removeItem(OPEN_PROJECT_KEY);
  } catch {
    // Same as above.
  }
}

/** The folder left by a crashed page, erased by this call; null if it cannot be both read and erased. */
export function takeOpenProject(): string | null {
  if (!isWatched()) {
    return null;
  }

  try {
    const dir = window.sessionStorage.getItem(OPEN_PROJECT_KEY);

    if (dir !== null) {
      window.sessionStorage.removeItem(OPEN_PROJECT_KEY);
    }

    return dir;
  } catch {
    return null;
  }
}
