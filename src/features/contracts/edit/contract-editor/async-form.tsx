import type { ContractEditorSlots } from '@/common/types/features/contracts/edit/contract-editor';
import { Notice } from '@/ui/components/notice';
import { useEditCommands, useEditSelect } from '@/features/contracts/edit/edit-context';
import { ExampleField, FieldBlock } from '@/features/contracts/edit/fields';
import { QueueNotices } from '@/features/contracts/edit/queue-fields';
import { AsyncAddress } from './async-address';
import { CodeCards } from './code-cards';
import { FormSection } from './form-section';

export function AsyncForm({ common }: ContractEditorSlots) {
  const isQueued = useEditSelect((data) => data.queue !== null);
  const isDuplicate = useEditSelect((data) => data.isDuplicateMessage);
  const { t } = useEditCommands();

  return (
    <>
      <QueueNotices />
      {isDuplicate ? (
        <Notice view="inline" tone="warning">
          {t('warn.duplicateMessage')}
        </Notice>
      ) : null}
      <AsyncAddress isQueued={isQueued} />
      {common}
      <FormSection title={t('section.message')}>
        <FieldBlock path={['headers']} label={t('block.headersAndKey')} />
        <FieldBlock path={['payload']} label={t('block.payload')} />
        <ExampleField path={['example']} label={t('example.message')} />
      </FormSection>
      <FormSection title={t('section.processingErrors')}>
        <CodeCards path={['errors']} />
      </FormSection>
    </>
  );
}
