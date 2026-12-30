import type { StorageEntry } from '@/common/types/storage/adapter';

export const NAME_LIMIT_CHARS = 60;

// Russian and Ukrainian share letters, and a letter alone does not tell the language, so each has
// one spelling for both: U+0433 is "g" and U+0438 is "i".
const TRANSLITERATION: Readonly<Record<string, string>> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  ґ: 'g',
  д: 'd',
  е: 'e',
  є: 'ye',
  ё: 'e',
  ж: 'zh',
  з: 'z',
  и: 'i',
  і: 'i',
  ї: 'yi',
  й: 'y',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'kh',
  ц: 'ts',
  ч: 'ch',
  ш: 'sh',
  щ: 'shch',
  ъ: '',
  ы: 'y',
  ь: '',
  э: 'e',
  ю: 'yu',
  я: 'ya',
  // Apostrophes sit inside Ukrainian words; dropping them keeps the word in one piece.
  "'": '',
  '’': '',
  ʼ: '',
};

function trimHyphens(text: string): string {
  return text.replace(/^-+|-+$/g, '');
}

/** Lowercase latin letters, digits and single hyphens, at most 60 characters; `fallback` when nothing is left. */
export function slugify(name: string, fallback: string): string {
  let out = '';

  for (const char of name.normalize('NFC').toLowerCase()) {
    out += TRANSLITERATION[char] ?? (/[a-z0-9]/.test(char) ? char : '-');
  }

  const slug = trimHyphens(trimHyphens(out.replace(/-+/g, '-')).slice(0, NAME_LIMIT_CHARS));

  return slug === '' ? fallback : slug;
}

// Windows device names; a file of this name (with any extension) cannot be created there.
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;

/**
 * `base`, or `base-2`, `base-3`, ... — the first one whose `base + extension` is not in `taken`
 * and whose name is not a reserved Windows device name.
 * `taken` holds lowercase names; the comparison ignores case. The base (with its suffix) stays within 60 characters.
 */
export function uniqueName(base: string, extension: string, taken: ReadonlySet<string>): string {
  for (let ordinal = 1; ; ordinal += 1) {
    const suffix = ordinal === 1 ? '' : `-${ordinal}`;
    const stem = trimHyphens(base.slice(0, NAME_LIMIT_CHARS - suffix.length));
    const candidate = `${stem}${suffix}`;

    if (RESERVED.test(candidate.toLowerCase())) {
      continue;
    }

    if (!taken.has(`${candidate}${extension}`.toLowerCase())) {
      return candidate;
    }
  }
}

/** The name as stored, or null when nothing is left after trimming. */
export function cleanName(name: string): string | null {
  const trimmed = name.trim();

  return trimmed === '' ? null : trimmed;
}

export function lowerNames(entries: readonly Pick<StorageEntry, 'name'>[]): Set<string> {
  return new Set(entries.map((entry) => entry.name.toLowerCase()));
}
