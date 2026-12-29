import type { ContractEditorSlots } from '@/common/types/features/contracts/contract-editor';
import { DATA_OPERATIONS } from '@/model';
import { useEditCommands } from '@/features/contracts/edit-context';
import {
  AreaField,
  ExampleField,
  FieldBlock,
  SegField,
  TextField,
  rawOptions,
} from '@/features/contracts/edit-fields';
import { CodeCards } from './code-cards';
import { Section } from './form-section';

export function DataForm({ common }: ContractEditorSlots) {
  const { t } = useEditCommands();

  return (
    <>
      <SegField
        path={['operation']}
        label={t('form.operation')}
        options={rawOptions(DATA_OPERATIONS)}
      />
      <TextField path={['object']} label={t('form.object')} mono />
      {common}
      <Section title={t('section.operation')}>
        <FieldBlock path={['condition']} label={t('block.condition')} />
        <AreaField path={['conditionText']} label={t('form.conditionText')} />
        <FieldBlock path={['data']} label={t('block.data')} />
      </Section>
      <Section title={t('section.result')}>
        <FieldBlock path={['result']} label={t('block.result')} />
        <ExampleField path={['example']} label={t('example.generic')} />
      </Section>
      <Section title={t('section.errors')}>
        <CodeCards path={['errors']} />
      </Section>
      <Section title={t('section.consistency')}>
        <AreaField path={['consistency']} label={t('section.consistency')} />
      </Section>
    </>
  );
}
