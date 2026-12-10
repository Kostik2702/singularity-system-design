import type { TFunction } from 'i18next';
import type { ModelError } from '../../../model/ops';
import type { ProjectError } from '../../../storage/projects';
import { errorReason, ProjectOpError, projectErrorText } from '../../app-context';

// tests/storage imports the class from here
export { ProjectOpError };

/** A message for the user above the sheet; text is made at render time so a language switch applies. */
export type Notice =
  | { kind: 'unsaved' }
  | { kind: 'load'; name: string; error: ProjectError }
  | { kind: 'create' | 'rename' | 'delete'; error: ProjectError }
  | { kind: 'rejected'; error: ModelError }
  | { kind: 'settings' };

export function noticeText(t: TFunction, notice: Notice): string {
  switch (notice.kind) {
    case 'unsaved':
      return t('editor.screen.alerts.unsaved');
    case 'settings':
      return t('editor.screen.alerts.settings');
    case 'load':
      return `${t('editor.screen.alerts.load', { name: notice.name })} ${projectErrorText(t, notice.error, 'read')}`;
    case 'create':
    case 'rename':
    case 'delete':
      return `${t(`editor.screen.alerts.${notice.kind}`)} ${projectErrorText(t, notice.error, 'write')}`;
    case 'rejected':
      switch (notice.error.code) {
        case 'empty_name':
          return t('editor.screen.alerts.rejectedEmptyName');
        default:
          return t('editor.screen.alerts.rejected');
      }
  }
}

/** The text for a failed write of the schema (status `error` of the persistence). */
export function saveErrorText(t: TFunction, error: Error | null): string {
  const reason = errorReason(t, error);
  return `${t('editor.screen.alerts.save')}${reason === '' ? '' : ` ${reason}`}`;
}
