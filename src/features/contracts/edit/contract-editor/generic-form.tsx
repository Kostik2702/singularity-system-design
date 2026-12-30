import type { ContractEditorSlots } from '@/common/types/features/contracts/edit/contract-editor';
import { useEditCommands } from '@/features/contracts/edit/edit-context';
import { ExampleField, FieldBlock, TextField } from '@/features/contracts/edit/fields';
import { CodeCards } from './code-cards';
import { FormSection } from './form-section';

export function GenericForm({ common }: ContractEditorSlots) {
  const { t } = useEditCommands();

  return (
    <>
      <TextField path={['operation']} label={t('form.operationName')} isMonospace />
      {common}
      <FormSection title={t('section.input')}>
        <FieldBlock path={['input']} label={t('block.input')} />
        <ExampleField path={['inputExample']} label={t('example.input')} />
      </FormSection>
      <FormSection title={t('section.result')}>
        <FieldBlock path={['output']} label={t('block.output')} />
        <ExampleField path={['outputExample']} label={t('example.output')} />
      </FormSection>
      <FormSection title={t('section.errors')}>
        <CodeCards path={['errors']} />
      </FormSection>
    </>
  );
}
