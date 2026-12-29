import type { ContractEditorSlots } from '@/common/types/features/contracts/contract-editor';
import { MESSAGE_DIRECTION } from '@/common/constants/model/message-direction';
import { useEditCommands, useEditSelect } from '@/features/contracts/edit-context';
import {
  ExampleField,
  FieldBlock,
  PartCards,
  TextField,
  newPartId,
} from '@/features/contracts/edit-fields';
import { getAt } from '@/features/contracts/edit-support';
import { CodeCards } from './code-cards';
import { Direction } from './direction-field';
import { Section } from './form-section';

export function WebSocketForm({ common }: ContractEditorSlots) {
  const first = useEditSelect((data) =>
    getAt(data.raw, ['message', 'direction']) === MESSAGE_DIRECTION.backward
      ? MESSAGE_DIRECTION.forward
      : MESSAGE_DIRECTION.backward,
  );
  const { t } = useEditCommands();

  return (
    <>
      <TextField path={['path']} label={t('form.wsPath')} mono />
      <TextField path={['message', 'name']} label={t('form.firstMessage')} mono />
      <Direction path={['message', 'direction']} />
      {common}
      <Section title={t('section.messages')}>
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
              <TextField path={at('name')} label={t('form.messageName')} mono />
              <Direction path={at('direction')} />
              <TextField path={at('when')} label={t('form.when')} />
              <FieldBlock path={at('fields')} label={t('block.fields')} />
              <ExampleField path={at('example')} label={t('example.message')} />
            </>
          )}
        </PartCards>
      </Section>
      <Section title={t('section.errors')}>
        <CodeCards path={['errors']} />
      </Section>
    </>
  );
}
