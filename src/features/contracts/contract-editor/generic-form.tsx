import type { ContractEditorSlots } from '@/common/types/features/contracts/contract-editor';
import { useEditCommands } from '@/features/contracts/edit-context';
import { ExampleField, FieldBlock, TextField } from '@/features/contracts/edit-fields';
import { CodeCards } from './code-cards';
import { Section } from './form-section';

export function GenericForm({ common }: ContractEditorSlots) {
  const { t } = useEditCommands();

  return (
    <>
      <TextField path={['operation']} label={t('form.operationName')} mono />
      {common}
      <Section title={t('section.input')}>
        <FieldBlock path={['input']} label={t('block.input')} />
        <ExampleField path={['inputExample']} label={t('example.input')} />
      </Section>
      <Section title={t('section.result')}>
        <FieldBlock path={['output']} label={t('block.output')} />
        <ExampleField path={['outputExample']} label={t('example.output')} />
      </Section>
      <Section title={t('section.errors')}>
        <CodeCards path={['errors']} />
      </Section>
    </>
  );
}
