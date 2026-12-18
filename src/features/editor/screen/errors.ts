import type { TFunction } from 'i18next';
import type { ContractsBlock } from '../../../editor';
import type { ModelError } from '../../../model/ops';
import type { Project, ProjectError } from '../../../storage/projects';
import { errorReason, ProjectOpError, projectErrorText } from '../../app-context';

// tests/storage imports the class from here
export { ProjectOpError };

/** A message for the user above the sheet; text is made at render time so a language switch applies. */
export type Notice =
  | { kind: 'unsaved' }
  | { kind: 'load'; name: string; error: ProjectError }
  | { kind: 'create' | 'rename' | 'delete'; error: ProjectError }
  | { kind: 'rejected'; error: ModelError }
  | { kind: 'noteEdgesDropped'; count: number }
  | { kind: 'duplicateEdge' | 'duplicateEdgeRetyped'; from: string; to: string; type: string }
  | { kind: 'settings' }
  /** The contracts file appeared after it was read: its copy lies at `path` (С-21). Shown once. */
  | { kind: 'contractsAside'; path: string };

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
    case 'contractsAside':
      // The key goes into the locales with the frame of the contracts view (CT-09); the English text is the wording of ux.md 2.5.
      return t('editor.screen.alerts.contractsAside', {
        path: notice.path,
        defaultValue:
          'The contracts file appeared on disk after it was read and was saved next to it as {{path}}; the contracts from the app are written.',
      });
    case 'noteEdgesDropped':
      return t('editor.screen.alerts.noteEdgesDropped', { count: notice.count });
    case 'duplicateEdge':
    case 'duplicateEdgeRetyped':
      return t(`editor.screen.alerts.${notice.kind}`, {
        from: notice.from,
        to: notice.to,
        type: notice.type,
      });
    case 'rejected':
      switch (notice.error.code) {
        case 'empty_name':
          return t('editor.screen.alerts.rejectedEmptyName');
        case 'note_edge':
          return t('editor.screen.alerts.rejectedNoteEdge');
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

/**
 * The reason the contracts view is blocked for a failed `loadContracts` (3.2.9, К-17). `schema_not_found` and
 * `unsafe_path` are `io` with the code in `detail`; so is every other failure that is not a format one.
 * `project` is the one the read was made with: it names the schema that holds the path of a `conflict`.
 */
export function contractsBlockOf(error: ProjectError, project: Project): ContractsBlock {
  switch (error.code) {
    case 'contracts_path_conflict': {
      const owner = project.manifest.schemas.find((entry) => entry.name === error.ownerName);
      return { code: 'conflict', path: error.path, ownerId: owner?.id ?? error.ownerName ?? '' };
    }
    case 'corrupt': {
      const first = error.formatErrors?.[0];
      return first === undefined
        ? { code: 'corrupt', path: error.path }
        : { code: 'corrupt', path: error.path, detail: first.message };
    }
    case 'newer_version':
      return { code: 'newer_version', path: error.path };
    case 'schema_not_found':
    case 'unsafe_path':
      return { code: 'io', path: error.path, detail: error.code };
    default:
      return { code: 'io', path: error.path };
  }
}
