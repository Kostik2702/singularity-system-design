import type { ContractFormKey } from '../../../common/types/model/contracts/contract';
import type { ContractPath } from '../../../common/types/model/contracts/contract-path';
import type { RawRecord } from '../../../common/types/shared/raw-record';
import { getAt, str } from '../edit-support';

/**
 * Обязательные текстовые поля формы по порядку: при входе в правку фокус получает первое пустое, без пустых первое
 * (ux.md §1.4; SSD-808, G-9). Списки и переключатели сюда не входят: список открылся бы от автоповтора Enter.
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
  const blank = controls.find((path) => str(getAt(raw, path)).trim() === '') ?? controls[0];

  return JSON.stringify(blank ?? []);
}
