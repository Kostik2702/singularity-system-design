import type { ContractEditorSlots } from '@/common/types/features/contracts/edit/contract-editor';
import { GRPC_CALLS, GRPC_STATUSES } from '@/model';
import { useEditCommands } from '@/features/contracts/edit/edit-context';
import {
  ExampleField,
  FieldBlock,
  PartCards,
  PickField,
  TextField,
  newPartId,
  rawOptions,
} from '@/features/contracts/edit/fields';
import { FormSection } from './form-section';

export function GrpcForm({ common }: ContractEditorSlots) {
  const { t } = useEditCommands();

  return (
    <>
      <TextField path={['service']} label={t('form.service')} isMonospace />
      <TextField path={['method']} label={t('form.rpcMethod')} isMonospace />
      <PickField path={['call']} label={t('form.callKind')} options={rawOptions(GRPC_CALLS)} />
      {common}
      <FormSection title={t('section.request')}>
        <FieldBlock path={['metadata']} label={t('block.metadata')} />
        <TextField path={['request', 'message']} label={t('form.message')} isMonospace />
        <FieldBlock path={['request', 'fields']} label={t('block.fields')} />
        <ExampleField path={['request', 'example']} label={t('example.request')} />
      </FormSection>
      <FormSection title={t('section.result')}>
        <TextField path={['response', 'message']} label={t('form.message')} isMonospace />
        <FieldBlock path={['response', 'fields']} label={t('block.fields')} />
        <ExampleField path={['response', 'example']} label={t('example.response')} />
      </FormSection>
      <FormSection title={t('section.errors')}>
        <PartCards
          path={['errors']}
          titleKey="part.error"
          deleteKey="deleteError"
          addKey="addError"
          make={() => ({ id: newPartId(), status: 'UNKNOWN' })}
        >
          {(at) => (
            <>
              <PickField
                path={at('status')}
                label={t('form.status')}
                options={rawOptions(GRPC_STATUSES)}
              />
              <TextField path={at('description')} label={t('field.description')} />
            </>
          )}
        </PartCards>
      </FormSection>
    </>
  );
}
