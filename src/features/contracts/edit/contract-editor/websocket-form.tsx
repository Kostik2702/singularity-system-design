import type { ContractEditorSlots } from '@/common/types/features/contracts/edit/contract-editor';
import { MESSAGE_DIRECTION } from '@/common/constants/model/contracts/message-direction';
import { useEditCommands, useEditSelect } from '@/features/contracts/edit/edit-context';
import {
  ExampleField,
  FieldBlock,
  PartCards,
  TextField,
  newPartId,
} from '@/features/contracts/edit/fields';
import { getAt } from '@/features/contracts/edit/edit-support';
import { CodeCards } from './code-cards';
import { DirectionField } from './direction-field';
import { FormSection } from './form-section';

export function WebSocketForm({ common }: ContractEditorSlots) {
  const first = useEditSelect((data) =>
    getAt(data.raw, ['message', 'direction']) === MESSAGE_DIRECTION.backward
      ? MESSAGE_DIRECTION.forward
      : MESSAGE_DIRECTION.backward,
  );
  const { t } = useEditCommands();

  return (
    <>
      <TextField path={['path']} label={t('form.wsPath')} isMonospace />
      <TextField path={['message', 'name']} label={t('form.firstMessage')} isMonospace />
      <DirectionField path={['message', 'direction']} />
      {common}
      <FormSection title={t('section.messages')}>
        <FieldBlock path={['message', 'fields']} label={t('block.fields')} />
        <ExampleField path={['message', 'example']} label={t('example.message')} />
        <PartCards
          path={['replies']}
          titleKey="part.reply"
          deleteKey="deleteReply"
          addKey="addReply"
          make={() => ({ id: newPartId(), name: '', direction: first })}
        >
          {(at) => (
            <>
              <TextField path={at('name')} label={t('form.messageName')} isMonospace />
              <DirectionField path={at('direction')} />
              <TextField path={at('when')} label={t('form.when')} />
              <FieldBlock path={at('fields')} label={t('block.fields')} />
              <ExampleField path={at('example')} label={t('example.message')} />
            </>
          )}
        </PartCards>
      </FormSection>
      <FormSection title={t('section.errors')}>
        <CodeCards path={['errors']} />
      </FormSection>
    </>
  );
}
