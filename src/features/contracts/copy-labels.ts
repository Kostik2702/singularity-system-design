import type {
  DetailCopyEntry,
  DetailCopyLabels,
  DetailCopyNumbering,
} from '../../common/types/features/contracts/contract-detail';
import type {
  DetailExampleItem,
  DetailItem,
  DetailSection,
} from '../../common/types/features/contracts/detail-model';
import type { Translate } from '../../common/types/features/contracts/translate';
import { DETAIL_ITEM_KIND } from '../../common/constants/features/detail-item-kind';

/**
 * Подписи кнопок копирования примеров в порядке показа: «<подпись>[, <код исхода>]». Совпавшие на карточке
 * (в том числе с сырым JSON, ключ `raw`) получают порядковый номер « (1)», « (2)» в порядке показа, пропуская уже занятые итоговые имена; уникальные не меняются.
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

  // Подписи нормализуются как в accname (trim + схлопывание пробелов): иначе «Ack» и «Ack » дали бы одно имя у читалки.
  for (const entry of entries) {
    entry.label = entry.label.trim().replace(/\s+/g, ' ');
  }

  return numberRepeated(entries);
}

function isExample(item: DetailItem): item is DetailExampleItem {
  return item.kind === DETAIL_ITEM_KIND.example;
}

/** Примеры одной части раздела: сама часть или примеры внутри исхода, с его кодом. */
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

function numberRepeated(entries: readonly DetailCopyEntry[]): DetailCopyLabels {
  const total = new Map<string, number>();

  for (const entry of entries) {
    total.set(entry.label, (total.get(entry.label) ?? 0) + 1);
  }

  const numbering: DetailCopyNumbering = {
    taken: new Set(
      entries.filter((entry) => total.get(entry.label) === 1).map((entry) => entry.label),
    ),
    next: new Map(),
  };
  const names = new Map<DetailItem, string>();
  let rawName: string | null = null;

  for (const entry of entries) {
    const label =
      total.get(entry.label)! > 1 ? takeNumberedLabel(numbering, entry.label) : entry.label;

    if (entry.key === null) {
      rawName = label;
    } else {
      names.set(entry.key, label);
    }
  }

  return { names, raw: rawName };
}

function takeNumberedLabel({ taken, next }: DetailCopyNumbering, repeated: string): string {
  // Номер пропускает занятые итоговые имена: буквальная подпись «Ack (1)» не должна совпасть с номерным «Ack (1)».
  let number = next.get(repeated) ?? 1;

  while (taken.has(`${repeated} (${number})`)) {
    number++;
  }

  const label = `${repeated} (${number})`;

  taken.add(label);
  next.set(repeated, number + 1);

  return label;
}
