import type { AsyncAddressProps } from '@/common/types/features/contracts/edit/contract-editor';
import { useEditCommands } from '@/features/contracts/edit/edit-context';
import { TextField } from '@/features/contracts/edit/fields';
import { CommitField, RoleField } from '@/features/contracts/edit/queue-fields';
import { DirectionField } from './direction-field';

export function AsyncAddress({ isQueued }: AsyncAddressProps) {
  const { t } = useEditCommands();

  if (isQueued) {
    return (
      <>
        <CommitField path={['channel']} label={t('form.channel')} isMonospace />
        <CommitField path={['name']} label={t('form.messageName')} isMonospace />
        <RoleField />
      </>
    );
  }

  return (
    <>
      <TextField path={['channel']} label={t('form.channel')} isMonospace />
      <TextField path={['name']} label={t('form.messageName')} isMonospace />
      <DirectionField path={['direction']} />
    </>
  );
}
