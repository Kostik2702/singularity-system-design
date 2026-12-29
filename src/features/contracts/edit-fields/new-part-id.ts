import { ID_PREFIX, newId } from '../../../model';

export function newPartId(): string {
  return newId(ID_PREFIX.part);
}
