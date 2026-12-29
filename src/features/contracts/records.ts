import type { UnreadContractRecord } from '../../common/types/features/contracts/rows';
import type { SliceEdge } from '../../common/types/features/contracts/slice';
import type { ContractRead } from '../../common/types/model/contracts/contract-read';
import { CONTRACT_READ_ERROR } from '../../common/constants/model/contract-read-error';
import { duplicateMessageIds, emptyContractsFile } from '../../model/contracts';
import { readEdgeContracts } from '../../model/contracts/forms';

const readCache = new WeakMap<readonly unknown[], readonly ContractRead[]>();

/** Чтение записей связи; записи неизменяемы, поэтому результат живёт, пока жив сам массив. */
export function readEdge(edge: SliceEdge): readonly ContractRead[] {
  const records = edge.contracts;

  if (records === null) {
    return [];
  }

  let reads = readCache.get(records);

  if (reads === undefined) {
    reads = readEdgeContracts(
      { ...emptyContractsFile(''), edges: { [edge.id]: records } },
      edge.id,
    );
    readCache.set(records, reads);
  }

  return reads;
}

export function contractIdOf(read: ContractRead, index: number): string {
  const raw = read.known ? read.contract : read.raw;
  const id = typeof raw === 'object' && raw !== null ? (raw as UnreadContractRecord).id : undefined;

  return typeof id === 'string' && id !== '' ? id : `#${index}`;
}

/** У контракта есть собственный id в файле: по нему команды дублирования и удаления находят запись (SSD-649; null и не-объект - нет). */
export function hasOwnId(read: ContractRead): boolean {
  const raw = read.known ? read.contract : read.raw;
  const id = typeof raw === 'object' && raw !== null ? (raw as UnreadContractRecord).id : undefined;

  return typeof id === 'string' && id !== '';
}

/** Чтение - повтор id: вторая и далее запись связи с тем же id (`duplicate_id`, SSD-674). */
export function isDuplicateIdRead(read: ContractRead): boolean {
  return !read.known && read.reason === CONTRACT_READ_ERROR.duplicateId;
}

/**
 * Ключ строки списка одной связи. У строки с id - `связь/id`; у строки без id (id контракта для неё только синтетический
 * `#N`, который может совпасть с настоящим id другой строки) - `связь#индекс`: в позиции после id связи там «#», а у
 * строки с id всегда «/», поэтому два ключа одной связи не совпадут при любых id. Строки без id бывают только в списке
 * одной связи (цепочка строится из сообщений с id), так что сравнение ключей разных связей не нужно.
 * Повтор id (SSD-668): второе и последующие вхождения того же id (`duplicate_id`) тоже идут по индексу, иначе у них тот же
 * `связь/id`, что у первого; первое вхождение сохраняет `связь/id`, и переходы по `связь/id` открывают именно его.
 */
export function rowKeyOf(edgeId: string, read: ContractRead, index: number): string {
  return hasOwnId(read) && !isDuplicateIdRead(read)
    ? `${edgeId}/${contractIdOf(read, index)}`
    : `${edgeId}#${index}`;
}

/** Места повторяющихся сообщений связи (FR-61); записи неизменяемы - результат живёт с массивом. */
const duplicateCache = new WeakMap<readonly unknown[], ReadonlySet<number>>();

export function duplicatesOf(edge: SliceEdge): ReadonlySet<number> {
  const records = edge.contracts;

  if (records === null) {
    return new Set();
  }

  let places = duplicateCache.get(records);

  if (places === undefined) {
    places = duplicateMessageIds(
      { ...emptyContractsFile(''), edges: { [edge.id]: records } },
      edge.id,
    );
    duplicateCache.set(records, places);
  }

  return places;
}
