import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import { HTTP_METHOD } from '@/common/constants/model/contracts/http-method';

export type RawEdgeLists = Record<string, unknown[]>;

export function createField(id: string, name = id) {
  return { id, name, type: 'string' };
}

export function createStringField(name: string) {
  return { id: `f_${name}`, name, type: 'string' };
}

export function createHttpEntry(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    form: EDGE_TYPE.http,
    method: HTTP_METHOD.GET,
    path: '/x',
    ...extra,
  };
}

export function createMessage(
  id: string,
  name: string,
  { direction, extra = {} }: { direction: string; extra?: Record<string, unknown> },
) {
  return {
    id,
    form: EDGE_TYPE.async,
    name,
    direction,
    ...extra,
  };
}

export function toOrderedFileText(doc: ContractsFile): string {
  return JSON.stringify({
    ...doc,
    edges: Object.fromEntries(
      Object.entries(doc.edges).sort(([leftKey], [rightKey]) => (leftKey < rightKey ? -1 : 1)),
    ),
  });
}
