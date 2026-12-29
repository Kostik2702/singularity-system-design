import type { FolderNameParts } from '../../common/types/features/projects/project-row';

/**
 * Two names look the same to a person when they differ only in case or in edge spaces
 * ("Shop" and "shop "), so the comparison ignores both.
 */
export function nameKey(name: string): string {
  return name.trim().toLowerCase();
}

/** Keys (see `nameKey`) of the names that occur at least twice in `names`. */
export function repeatedNameKeys(names: readonly string[]): Set<string> {
  const seen = new Set<string>();
  const repeated = new Set<string>();

  for (const name of names) {
    const key = nameKey(name);

    if (seen.has(key)) {
      repeated.add(key);
    }

    seen.add(key);
  }

  return repeated;
}

/** The last segment of a project folder path (either separator, trailing separators ignored). */
export function folderName(dir: string): string {
  const parts = dir.split(/[\\/]/).filter((part) => part !== '');

  return parts[parts.length - 1] ?? dir;
}

/** How many last characters of a folder name always stay visible (covers the `-2`..`-99` suffix). */
const FOLDER_TAIL_LENGTH = 8;

/**
 * Splits a folder name into a shrinkable `head` and a `tail` of the last `tailLength` characters
 * (by code point). `head + tail` is always the whole name; `head` is empty for short names.
 */
export function splitFolderName(
  name: string,
  tailLength: number = FOLDER_TAIL_LENGTH,
): FolderNameParts {
  const chars = Array.from(name);
  const cut = Math.max(0, chars.length - tailLength);

  return { head: chars.slice(0, cut).join(''), tail: chars.slice(cut).join('') };
}
