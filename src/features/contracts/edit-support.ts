import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { isRawRecord } from '@/model';

export function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function getAt(root: unknown, path: ContractPath): unknown {
  let current = root;

  for (const step of path) {
    if (typeof step === 'string') {
      if (!isRawRecord(current) || !Object.hasOwn(current, step)) {
        return undefined;
      }

      current = current[step];
    } else if (typeof step === 'number') {
      current = Array.isArray(current) ? current[step] : undefined;
    } else {
      current = Array.isArray(current)
        ? current.find((item) => isRawRecord(item) && item['id'] === step.id)
        : undefined;
    }
  }

  return current;
}

/** Paths are arrays, so they are compared by this key, also with `ContractWarning.path`. */
export function pathKey(path: ContractPath): string {
  return JSON.stringify(path);
}

export function isJsonText(text: string): boolean {
  try {
    JSON.parse(text);

    return true;
  } catch {
    return false;
  }
}

export function partsAt(root: unknown, path: ContractPath): RawRecord[] {
  const list = getAt(root, path);

  return Array.isArray(list)
    ? list.filter((item): item is RawRecord => isRawRecord(item) && typeof item['id'] === 'string')
    : [];
}
