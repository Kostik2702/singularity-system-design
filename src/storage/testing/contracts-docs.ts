import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import { HTTP_METHOD } from '@/common/constants/model/contracts/http-method';

export function createStoredDoc(schemaId: string): ContractsFile {
  return {
    formatVersion: 1,
    schemaId,
    edges: { e_1: [{ id: 'c_1', form: EDGE_TYPE.http, method: HTTP_METHOD.GET, path: '/a' }] },
  };
}
