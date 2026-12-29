import { memo } from 'react';
import type { ContractEditorProps } from '../../../common/types/features/contracts/contract-editor';
import type { ContractFormKey } from '../../../common/types/model/contracts/contract';
import { Notice } from '../../../ui/components/notice';
import { useEditCommands } from '../edit-context';
import { CommonFields } from './common-fields';
import { FORM_EDITORS } from './form-editors';

/** Ключ части, которой не хватает, - ключ подписи в пространстве `contracts` (для заметки FR-35). */
const MISSING_LABELS: Readonly<Record<ContractFormKey, Readonly<Record<string, string>>>> = {
  http: { method: 'form.method', path: 'form.path' },
  grpc: { service: 'form.service', method: 'form.rpcMethod' },
  websocket: { message: 'form.firstMessage' },
  async: { name: 'form.messageName' },
  data: { operation: 'form.operation', object: 'form.object' },
  generic: { operation: 'form.operationName' },
};

/** Режим правки детали (ux.md §2.3): общие поля, ответственность сторон и разделы формы контракта. */
export const ContractEditor = memo(function ContractEditor({ form, missing }: ContractEditorProps) {
  const { t } = useEditCommands();
  const Form = FORM_EDITORS[form];
  const what = missing
    .map((part) => t(MISSING_LABELS[form][part] ?? part).toLowerCase())
    .join(', ');

  return (
    <div data-testid="contract-editor" className="flex flex-col gap-4">
      {missing.length === 0 ? null : (
        <Notice view="inline" tone="neutral">
          {t('incompleteNote', { what })}
        </Notice>
      )}
      <Form common={<CommonFields />} />
    </div>
  );
}, isSameNote);

// `missing` приходит новым массивом из описания на каждое нажатие; от его состава зависит только заметка вверху
function isSameNote(previous: ContractEditorProps, next: ContractEditorProps): boolean {
  return previous.form === next.form && previous.missing.join('\n') === next.missing.join('\n');
}
