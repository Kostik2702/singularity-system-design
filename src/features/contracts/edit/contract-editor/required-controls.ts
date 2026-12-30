import type { ContractFormKey } from '@/common/types/model/contracts/contract';
import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { getAt, textOf } from '@/features/contracts/edit/edit-support';

/**
 * Edit mode focuses the first empty one of these fields, or the first one when none is empty.
 * Lists and toggles are left out: an auto-repeating Enter would open a list.
 */
const REQUIRED_CONTROLS: Readonly<Record<ContractFormKey, readonly ContractPath[]>> = {
  http: [['path']],
  grpc: [['service'], ['method']],
  websocket: [['message', 'name']],
  async: [['name']],
  data: [['object']],
  generic: [['operation']],
};

export function firstControlKey(form: ContractFormKey, raw: RawRecord): string {
  const controls = REQUIRED_CONTROLS[form];
  const blank = controls.find((path) => textOf(getAt(raw, path)).trim() === '') ?? controls[0];

  return JSON.stringify(blank ?? []);
}
