import type { TFunction } from 'i18next';
import type { ContractsBlock, ContractsCorruptReason } from '../../../common/types/editor/store';
import type { EditorNotice } from '../../../common/types/features/editor/screen-notices';
import type { Project, ProjectError } from '../../../common/types/storage/project';
import { NOTICE_KIND } from '../../../common/constants/features/notice-kind';
import { PROJECT_ERROR_PHASE } from '../../../common/constants/features/project-error-phase';
import { SCHEMA_OWNER } from '../../../common/constants/storage/schema-owner';
import { MODEL_OP_ERROR } from '../../../common/constants/model/model-op-error';
import { FORMAT_ERROR } from '../../../common/constants/storage/format-error';
import { CONTRACTS_CORRUPT_REASON } from '../../../common/constants/editor/contracts-corrupt-reason';
import { PROJECT_ERROR } from '../../../common/constants/storage/project-error';
import { CONTRACTS_READ_FAILURE } from '../../../common/constants/editor/contracts-read-failure';
import { DOC_PART } from '../../../common/constants/model/doc-part';
import { errorReason, ProjectOpError, projectErrorText } from '../../app-context';

// tests/storage imports the class from here
export { ProjectOpError };

export function noticeText(t: TFunction, notice: EditorNotice): string {
  switch (notice.kind) {
    case NOTICE_KIND.unsaved:
      return t('editor.screen.alerts.unsaved');
    case NOTICE_KIND.settings:
      return t('editor.screen.alerts.settings');
    case NOTICE_KIND.viewFailed:
      return t('app.error.title');
    case NOTICE_KIND.load:
      return `${t('editor.screen.alerts.load', { name: notice.name })} ${projectErrorText(t, notice.error, PROJECT_ERROR_PHASE.read)}`;
    case NOTICE_KIND.create:
    case NOTICE_KIND.rename:
    case NOTICE_KIND.delete:
      return `${t(`editor.screen.alerts.${notice.kind}`)} ${projectErrorText(t, notice.error, PROJECT_ERROR_PHASE.write)}`;
    case NOTICE_KIND.deletedFileKept: {
      const { name, path, owner, file } = notice;

      return t('editor.screen.alerts.deletedFileKept', { name, path, owner, file });
    }

    case NOTICE_KIND.contractsAside: {
      const { path, dropped, other } = notice;

      if (other === SCHEMA_OWNER.unknown) {
        return t('editor.screen.alerts.contractsAsideOther', { path });
      }

      if (other) {
        return t('editor.screen.alerts.contractsAsideOwner', { path, ...other });
      }

      return t(`editor.screen.alerts.${dropped ? 'contractsAsideDropped' : 'contractsAside'}`, {
        path,
      });
    }

    case NOTICE_KIND.contractsStartedOver: {
      const { path, other } = notice;

      return other
        ? t('editor.screen.alerts.contractsStartedOverOwner', { path, ...other })
        : t('editor.screen.alerts.contractsStartedOver', { path });
    }

    case NOTICE_KIND.reverseBlocked:
      return t('editor.screen.alerts.reverseBlocked', { path: notice.path });
    case NOTICE_KIND.reverseNewerVersion:
      return t('editor.screen.alerts.reverseNewerVersion');
    case NOTICE_KIND.reverseUnknownForm:
      return t('editor.screen.alerts.reverseUnknownForm');
    case NOTICE_KIND.noteEdgesDropped:
    case NOTICE_KIND.orphanLayout:
      return t(`editor.screen.alerts.${notice.kind}`, { count: notice.count });
    case NOTICE_KIND.duplicateEdge:
    case NOTICE_KIND.duplicateEdgeRetyped:
      return t(`editor.screen.alerts.${notice.kind}`, {
        from: notice.from,
        to: notice.to,
        type: notice.type,
      });
    case NOTICE_KIND.rejected:
      switch (notice.error.code) {
        case MODEL_OP_ERROR.emptyName:
          return t('editor.screen.alerts.rejectedEmptyName');
        case MODEL_OP_ERROR.noteEdge:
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
): ContractsCorruptReason | undefined {
  if (first.code === FORMAT_ERROR.invalidJson) {
    return first.line === undefined
      ? undefined
      : { kind: CONTRACTS_CORRUPT_REASON.json, line: first.line };
  }

  return { kind: CONTRACTS_CORRUPT_REASON.shape, at: first.path ?? '' };
}

/**
 * The reason the contracts view is blocked for a failed `loadContracts` (3.2.9, К-17). `schema_not_found` and
 * `unsafe_path` are `io` with the code in `detail`; so is every other failure that is not a format one.
 * `project` is the one the read was made with: it names the schema that holds the path of a `conflict`.
 */
export function contractsBlockOf(error: ProjectError, project: Project): ContractsBlock {
  switch (error.code) {
    case PROJECT_ERROR.contractsPathConflict: {
      // an error without the id: the name is the only key, and it is not unique
      const entries = project.manifest.schemas;
      const owner =
        error.ownerId === undefined
          ? entries.find((entry) => entry.name === error.ownerName)
          : entries.find((entry) => entry.id === error.ownerId);
      const conflict = {
        code: CONTRACTS_READ_FAILURE.conflict,
        path: error.path,
        ownerId: error.ownerId ?? owner?.id ?? error.ownerName ?? '',
      } as const;
      // a shared contracts file gets its own text, which names the schema file of the owner; none found - the old text
      const ownerFile = error.ownerFile ?? owner?.file;

      return error.clash === DOC_PART.contracts && ownerFile !== undefined
        ? { ...conflict, clash: DOC_PART.contracts, ownerFile }
        : conflict;
    }

    case PROJECT_ERROR.corrupt: {
      const first = error.formatErrors?.[0];
      const reason = first === undefined ? undefined : corruptReasonOf(first);

      return reason === undefined
        ? { code: CONTRACTS_READ_FAILURE.corrupt, path: error.path }
        : { code: CONTRACTS_READ_FAILURE.corrupt, path: error.path, reason };
    }

    case PROJECT_ERROR.newerVersion:
      return { code: CONTRACTS_READ_FAILURE.newerVersion, path: error.path };
    case PROJECT_ERROR.schemaNotFound:
    case PROJECT_ERROR.unsafePath:
      return { code: CONTRACTS_READ_FAILURE.io, path: error.path, detail: error.code };
    default:
      return { code: CONTRACTS_READ_FAILURE.io, path: error.path };
  }
}
