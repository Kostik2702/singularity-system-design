import type { ContractEditorSlots } from '@/common/types/features/contracts/edit/contract-editor';
import { HTTP_METHODS } from '@/model';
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

export function HttpForm({ common }: ContractEditorSlots) {
  const { t } = useEditCommands();

  return (
    <>
      <PickField path={['method']} label={t('form.method')} options={rawOptions(HTTP_METHODS)} />
      <TextField path={['path']} label={t('form.path')} isMonospace />
      {common}
      <FormSection title={t('section.request')}>
        <TextField
          path={['contentType']}
          label={t('form.contentType')}
          isMonospace
          placeholder="application/json"
        />
        <FieldBlock path={['pathParams']} label={t('block.pathParams')} />
        <FieldBlock path={['query']} label={t('block.query')} />
        <FieldBlock path={['headers']} label={t('block.headers')} />
        <FieldBlock path={['body']} label={t('block.requestBody')} />
        <ExampleField path={['example']} label={t('example.request')} />
      </FormSection>
      <FormSection title={t('section.responses')}>
        <PartCards
          path={['responses']}
          titleKey="part.response"
          deleteKey="deleteResponse"
          addKey="addResponse"
          make={() => ({ id: newPartId() })}
        >
          {(at) => (
            <>
              <TextField path={at('status')} label={t('field.code')} isMonospace isNumeric />
              <TextField path={at('description')} label={t('field.description')} />
              <FieldBlock path={at('headers')} label={t('block.headers')} />
              <FieldBlock path={at('body')} label={t('block.responseBody')} />
              <ExampleField path={at('example')} label={t('example.response')} />
            </>
          )}
        </PartCards>
      </FormSection>
    </>
  );
}
