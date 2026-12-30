import type { ContractEditorSlots } from '@/common/types/features/contracts/edit/contract-editor';
import { DATA_OPERATIONS } from '@/model';
import { useEditCommands } from '@/features/contracts/edit/edit-context';
import {
  AreaField,
  ExampleField,
  FieldBlock,
  SegmentedField,
  TextField,
  rawOptions,
} from '@/features/contracts/edit/fields';
import { CodeCards } from './code-cards';
import { FormSection } from './form-section';

export function DataForm({ common }: ContractEditorSlots) {
  const { t } = useEditCommands();

  return (
    <>
      <SegmentedField
        path={['operation']}
        label={t('form.operation')}
        options={rawOptions(DATA_OPERATIONS)}
      />
      <TextField path={['object']} label={t('form.object')} isMonospace />
      {common}
      <FormSection title={t('section.operation')}>
        <FieldBlock path={['condition']} label={t('block.condition')} />
        <AreaField path={['conditionText']} label={t('form.conditionText')} />
        <FieldBlock path={['data']} label={t('block.data')} />
      </FormSection>
      <FormSection title={t('section.result')}>
        <FieldBlock path={['result']} label={t('block.result')} />
        <ExampleField path={['example']} label={t('example.generic')} />
      </FormSection>
      <FormSection title={t('section.errors')}>
        <CodeCards path={['errors']} />
      </FormSection>
      <FormSection title={t('section.consistency')}>
        <AreaField path={['consistency']} label={t('section.consistency')} />
      </FormSection>
    </>
  );
}
