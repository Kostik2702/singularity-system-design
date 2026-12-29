import type { Contract, ContractFormKey } from '../../../common/types/model/contracts/contract';
import type { ContractFormDef } from '../../../common/types/model/contracts/contract-form';
import { asyncForm } from './async';
import { dataForm } from './data';
import { genericForm } from './generic';
import { grpcForm } from './grpc';
import { httpForm } from './http';
import { webSocketForm } from './websocket';

/** One entry per form; a new form that is missing here is a type error. */
export const CONTRACT_FORMS: {
  readonly [K in ContractFormKey]: ContractFormDef<Extract<Contract, { form: K }>>;
} = {
  http: httpForm,
  websocket: webSocketForm,
  grpc: grpcForm,
  async: asyncForm,
  data: dataForm,
  generic: genericForm,
};

/** The definition of the form a contract of that form belongs to (a union cannot index the table itself). */
export const formDefOf = (c: Contract): ContractFormDef<Contract> =>
  CONTRACT_FORMS[c.form] as ContractFormDef<Contract>;

export const isFormKey = (form: string): form is ContractFormKey =>
  Object.hasOwn(CONTRACT_FORMS, form);
