import type {
  DetailCopyEntry,
  DetailCopyLabels,
  DetailCopyNumbering,
} from '@/common/types/features/contracts/contract-detail';
import type {
  DetailExampleItem,
  DetailItem,
  DetailSection,
} from '@/common/types/features/contracts/detail-model';
import type { Translate } from '@/common/types/features/contracts/translate';
import { DETAIL_ITEM_KIND } from '@/common/constants/features/contracts/detail-item-kind';

/**
 * Copy buttons with the same name get " (1)", " (2)" in the order shown,
 * so that a screen reader tells them apart.
 */
export function copyLabels(
  sections: readonly DetailSection[],
  raw: string | null,
  t: Translate,
): DetailCopyLabels {
  const entries: DetailCopyEntry[] = [];

  if (raw !== null) {
    entries.push({ key: null, label: raw });
  }

  for (const section of sections) {
    for (const item of section.items) {
      entries.push(...exampleEntries(item, t));
    }
  }

  // Normalised as accessible names are, or "Ack" and "Ack " would sound the same.
  for (const entry of entries) {
    entry.label = entry.label.trim().replace(/\s+/g, ' ');
  }

  return numberRepeated(entries);
}

function isExample(item: DetailItem): item is DetailExampleItem {
  return item.kind === DETAIL_ITEM_KIND.example;
}

function exampleEntries(item: DetailItem, t: Translate): DetailCopyEntry[] {
  if (isExample(item)) {
    return [{ key: item, label: t(item.caption) }];
  }

  if (item.kind !== DETAIL_ITEM_KIND.outcome) {
    return [];
  }

  return item.items.filter(isExample).map((inner) => {
    const caption = t(inner.caption);

    return { key: inner, label: item.code.trim() === '' ? caption : `${caption}, ${item.code}` };
  });
}

function repeatedLabels(entries: readonly DetailCopyEntry[]): ReadonlySet<string> {
  const seen = new Set<string>();
  const repeated = new Set<string>();

  for (const { label } of entries) {
    if (seen.has(label)) {
      repeated.add(label);
    }

    seen.add(label);
  }

  return repeated;
}

function numberRepeated(entries: readonly DetailCopyEntry[]): DetailCopyLabels {
  const repeated = repeatedLabels(entries);
  const numbering: DetailCopyNumbering = {
    taken: new Set(
      entries.filter((entry) => !repeated.has(entry.label)).map((entry) => entry.label),
    ),
    next: new Map(),
  };
  const names = new Map<DetailItem, string>();
  let rawName: string | null = null;

  for (const entry of entries) {
    const label = repeated.has(entry.label)
      ? takeNumberedLabel(numbering, entry.label)
      : entry.label;

    if (entry.key === null) {
      rawName = label;
    } else {
      names.set(entry.key, label);
    }
  }

  return { names, raw: rawName };
}

function takeNumberedLabel({ taken, next }: DetailCopyNumbering, repeated: string): string {
  // Skip names already taken: a literal caption "Ack (1)" must not meet a numbered "Ack (1)".
  let number = next.get(repeated) ?? 1;

  while (taken.has(`${repeated} (${number})`)) {
    number++;
  }

  const label = `${repeated} (${number})`;

  taken.add(label);
  next.set(repeated, number + 1);

  return label;
}
