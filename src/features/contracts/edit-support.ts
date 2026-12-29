import type { ContractPath } from '../../common/types/model/contracts/contract-path';
import type { RawRecord } from '../../common/types/shared/raw-record';

export const isRaw = (value: unknown): value is RawRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const str = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Значение по пути контракта: ключ, индекс или часть по `{ id }`; нет пути - `undefined`. */
export function getAt(root: unknown, path: ContractPath): unknown {
  let cur = root;

  for (const step of path) {
    if (typeof step === 'string') {
      if (!isRaw(cur) || !Object.hasOwn(cur, step)) {
        return undefined;
      }

      cur = cur[step];
    } else if (typeof step === 'number') {
      cur = Array.isArray(cur) ? cur[step] : undefined;
    } else {
      cur = Array.isArray(cur) ? cur.find((x) => isRaw(x) && x['id'] === step.id) : undefined;
    }
  }

  return cur;
}

/** Ключ пути для сравнения с путями предупреждений модели (`ContractWarning.path`). */
export const pathKey = (path: ContractPath): string => JSON.stringify(path);

export const isJsonText = (text: string): boolean => {
  try {
    JSON.parse(text);

    return true;
  } catch {
    return false;
  }
};

/** Части списка по пути: только записи-объекты с `id`. */
export function partsAt(root: unknown, path: ContractPath): RawRecord[] {
  const list = getAt(root, path);

  return Array.isArray(list)
    ? list.filter((x): x is RawRecord => isRaw(x) && typeof x['id'] === 'string')
    : [];
}
