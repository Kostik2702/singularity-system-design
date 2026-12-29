import type { TFunction } from 'i18next';
import type { ContractsBlock, CorruptReason } from '../../../editor';
import type { ModelError } from '../../../model/ops';
import type { KeptFile, OtherFile, Project, ProjectError } from '../../../storage/projects';
import { errorReason, ProjectOpError, projectErrorText } from '../../app-context';

// tests/storage imports the class from here
export { ProjectOpError };

/**
 * What the opening of a schema took out of it. Told by bars of their own, never in `notice`, where any other action
 * or message would replace it (SSD-186).
 */
export type OpeningRemoval = 'noteEdgesDropped' | 'orphanLayout';

/** A message for the user above the sheet; text is made at render time so a language switch applies. */
export type Notice =
  | { kind: 'unsaved' }
  /** The schema `name` is deleted, and its file was left: it holds another schema of the project (SSD-790). */
  | ({ kind: 'deletedFileKept'; name: string } & KeptFile)
  | { kind: 'load'; name: string; error: ProjectError }
  | { kind: 'create' | 'rename' | 'delete'; error: ProjectError }
  | { kind: 'rejected'; error: ModelError }
  | { kind: OpeningRemoval; count: number }
  | { kind: 'duplicateEdge' | 'duplicateEdgeRetyped'; from: string; to: string; type: string }
  | { kind: 'settings' }
  /** The contracts view failed to load or to draw; the screen went back to the schema. */
  | { kind: 'viewFailed' }
  /**
   * The contracts file appeared after it was read (С-21), or (`dropped`) held contracts of edges that are not in the
   * schema (SSD-893), or (`other`) was not a file of this schema (SSD-968): its copy lies at `path`. Shown once.
   */
  | { kind: 'contractsAside'; path: string; dropped?: true; other?: OtherFile }
  /** "Start over" of a corrupt or foreign file made its copy at `path` (С-21). Shown once. */
  | { kind: 'contractsStartedOver'; path: string; other?: Exclude<OtherFile, 'unknown'> }
  /** The reversal of an edge was refused: the contracts file at `path` could not be read (FR-138). */
  | { kind: 'reverseBlocked'; path: string }
  /** The reversal was refused: the contracts file was written by a newer version of the app. */
  | { kind: 'reverseNewerVersion' }
  /** The reversal was refused: the edge has a contract of a form this version does not know. */
  | { kind: 'reverseUnknownForm' };

export function noticeText(t: TFunction, notice: Notice): string {
  switch (notice.kind) {
    case 'unsaved':
      return t('editor.screen.alerts.unsaved');
    case 'settings':
      return t('editor.screen.alerts.settings');
    case 'viewFailed':
      return t('app.error.title');
    case 'load':
      return `${t('editor.screen.alerts.load', { name: notice.name })} ${projectErrorText(t, notice.error, 'read')}`;
    case 'create':
    case 'rename':
    case 'delete':
      return `${t(`editor.screen.alerts.${notice.kind}`)} ${projectErrorText(t, notice.error, 'write')}`;
    case 'deletedFileKept': {
      const { name, path, owner, file } = notice;

      return t('editor.screen.alerts.deletedFileKept', { name, path, owner, file });
    }

    case 'contractsAside': {
      const { path, dropped, other } = notice;

      if (other === 'unknown') {
        return t('editor.screen.alerts.contractsAsideOther', { path });
      }

      if (other) {
        return t('editor.screen.alerts.contractsAsideOwner', { path, ...other });
      }

      return t(`editor.screen.alerts.${dropped ? 'contractsAsideDropped' : 'contractsAside'}`, {
        path,
      });
    }

    case 'contractsStartedOver': {
      const { path, other } = notice;

      return other
        ? t('editor.screen.alerts.contractsStartedOverOwner', { path, ...other })
        : t('editor.screen.alerts.contractsStartedOver', { path });
    }

    case 'reverseBlocked':
      return t('editor.screen.alerts.reverseBlocked', { path: notice.path });
    case 'reverseNewerVersion':
      return t('editor.screen.alerts.reverseNewerVersion');
    case 'reverseUnknownForm':
      return t('editor.screen.alerts.reverseUnknownForm');
    case 'noteEdgesDropped':
    case 'orphanLayout':
      return t(`editor.screen.alerts.${notice.kind}`, { count: notice.count });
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

/** The reason of a damaged file as data for the panel to translate; the engine's `message` never goes into it. */
function corruptReasonOf(
  first: NonNullable<ProjectError['formatErrors']>[number],
): CorruptReason | undefined {
  if (first.code === 'invalid_json') {
    return first.line === undefined ? undefined : { kind: 'json', line: first.line };
  }

  return { kind: 'shape', at: first.path ?? '' };
}

/**
 * The reason the contracts view is blocked for a failed `loadContracts` (3.2.9, К-17). `schema_not_found` and
 * `unsafe_path` are `io` with the code in `detail`; so is every other failure that is not a format one.
 * `project` is the one the read was made with: it names the schema that holds the path of a `conflict`.
 */
export function contractsBlockOf(error: ProjectError, project: Project): ContractsBlock {
  switch (error.code) {
    case 'contracts_path_conflict': {
      // an error without the id: the name is the only key, and it is not unique
      const entries = project.manifest.schemas;
      const owner =
        error.ownerId === undefined
          ? entries.find((entry) => entry.name === error.ownerName)
          : entries.find((entry) => entry.id === error.ownerId);
      const conflict = {
        code: 'conflict',
        path: error.path,
        ownerId: error.ownerId ?? owner?.id ?? error.ownerName ?? '',
      } as const;
      // a shared contracts file gets its own text, which names the schema file of the owner; none found - the old text
      const ownerFile = error.ownerFile ?? owner?.file;

      return error.clash === 'contracts' && ownerFile !== undefined
        ? { ...conflict, clash: 'contracts', ownerFile }
        : conflict;
    }

    case 'corrupt': {
      const first = error.formatErrors?.[0];
      const reason = first === undefined ? undefined : corruptReasonOf(first);

      return reason === undefined
        ? { code: 'corrupt', path: error.path }
        : { code: 'corrupt', path: error.path, reason };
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
