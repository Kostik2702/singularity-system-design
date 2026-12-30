import type { Contract, ContractFormKey } from '@/common/types/model/contracts/contract';
import type {
  ContractFormDefinition,
  ContractFormTable,
} from '@/common/types/model/contracts/contract-form';
import { asyncForm } from './async';
import { dataForm } from './data';
import { genericForm } from './generic';
import { grpcForm } from './grpc';
import { httpForm } from './http';
import { webSocketForm } from './websocket';

/** A new form that is missing here is a type error. */
export const CONTRACT_FORMS: ContractFormTable = {
  http: httpForm,
  websocket: webSocketForm,
  grpc: grpcForm,
  async: asyncForm,
  data: dataForm,
  generic: genericForm,
};

/** A union cannot index the table itself. */
export function formDefinitionOf(contract: Contract): ContractFormDefinition<Contract> {
  return CONTRACT_FORMS[contract.form] as ContractFormDefinition<Contract>;
}

export function isFormKey(form: string): form is ContractFormKey {
  return Object.hasOwn(CONTRACT_FORMS, form);
}
