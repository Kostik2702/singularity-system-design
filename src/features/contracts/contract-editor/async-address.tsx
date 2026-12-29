import type { AsyncAddressProps } from '@/common/types/features/contracts/contract-editor';
import { useEditCommands } from '@/features/contracts/edit-context';
import { TextField } from '@/features/contracts/edit-fields';
import { CommitField, RoleField } from '@/features/contracts/queue-fields';
import { Direction } from './direction-field';

export function AsyncAddress({ isQueued }: AsyncAddressProps) {
  const { t } = useEditCommands();

  if (isQueued) {
    return (
      <>
        <CommitField path={['channel']} label={t('form.channel')} mono />
        <CommitField path={['name']} label={t('form.messageName')} mono />
        <RoleField />
      </>
    );
  }

  return (
    <>
      <TextField path={['channel']} label={t('form.channel')} mono />
      <TextField path={['name']} label={t('form.messageName')} mono />
      <Direction path={['direction']} />
    </>
  );
}
