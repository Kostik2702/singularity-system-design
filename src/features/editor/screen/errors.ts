import type { TFunction } from 'i18next';
import type { ModelError } from '../../../model/ops';
import type { ProjectError } from '../../../storage/projects';

/** A failed project operation inside the persistence `save`; `lastError` of the persistence carries it. */
export class ProjectOpError extends Error {
  readonly projectError: ProjectError;

  constructor(projectError: ProjectError) {
    super(`Project operation failed: ${projectError.code} (${projectError.path})`);
    this.name = 'ProjectOpError';
    this.projectError = projectError;
  }
}

/** What the user is told is wrong with the file; `phase` picks the wording for the generic failure. */
export function describeProjectError(
  t: TFunction,
  error: ProjectError,
  phase: 'read' | 'write',
): string {
  const path = error.path;
  switch (error.code) {
    case 'corrupt':
      return t('errors.fileCorrupted', { path });
    case 'newer_version':
      return t('errors.fileTooNew', { path });
    default:
      return t(phase === 'read' ? 'errors.readFailed' : 'errors.writeFailed', { path });
  }
}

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
      return `${t('editor.screen.alerts.load', { name: notice.name })} ${describeProjectError(t, notice.error, 'read')}`;
    case 'create':
    case 'rename':
    case 'delete':
      return `${t(`editor.screen.alerts.${notice.kind}`)} ${describeProjectError(t, notice.error, 'write')}`;
    case 'rejected':
      switch (notice.error.code) {
        case 'empty_name':
          return t('editor.screen.alerts.rejectedEmptyName');
        case 'self_loop':
          return t('editor.screen.alerts.rejectedSelfLoop');
        default:
          return t('editor.screen.alerts.rejected');
      }
  }
}

/** The text for a failed write of the schema (status `error` of the persistence). */
export function saveErrorText(t: TFunction, error: Error | null): string {
  const reason =
    error instanceof ProjectOpError
      ? ` ${describeProjectError(t, error.projectError, 'write')}`
      : '';
  return `${t('editor.screen.alerts.save')}${reason}`;
}
