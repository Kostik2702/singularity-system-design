import type { AsyncAddressProps } from '@/common/types/features/contracts/contract-editor';
import { useEditCommands } from '@/features/contracts/edit-context';
import { TextField } from '@/features/contracts/edit-fields';
import { CommitField, RoleField } from '@/features/contracts/queue-fields';
import { DirectionField } from './direction-field';

export function AsyncAddress({ isQueued }: AsyncAddressProps) {
  const { t } = useEditCommands();

  if (isQueued) {
    return (
      <>
        <CommitField path={['channel']} label={t('form.channel')} isMono />
        <CommitField path={['name']} label={t('form.messageName')} isMono />
        <RoleField />
      </>
    );
  }

  return (
    <>
      <TextField path={['channel']} label={t('form.channel')} isMono />
      <TextField path={['name']} label={t('form.messageName')} isMono />
      <DirectionField path={['direction']} />
    </>
  );
}
