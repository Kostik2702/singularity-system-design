import type { ReactNode } from 'react';
import type { ContractEditorSlots } from '../../../common/types/features/contracts/contract-editor';
import type { ContractFormKey } from '../../../common/types/model/contracts/contract';
import { AsyncForm } from './async-form';
import { DataForm } from './data-form';
import { GenericForm } from './generic-form';
import { GrpcForm } from './grpc-form';
import { HttpForm } from './http-form';
import { WebSocketForm } from './websocket-form';

/** Редактор по форме: таблица, как `BUILDERS` чтения, - без ветвления по форме внутри компонентов. */
export const FORM_EDITORS: Readonly<
  Record<ContractFormKey, (slots: ContractEditorSlots) => ReactNode>
> = {
  http: HttpForm,
  grpc: GrpcForm,
  websocket: WebSocketForm,
  async: AsyncForm,
  data: DataForm,
  generic: GenericForm,
};
