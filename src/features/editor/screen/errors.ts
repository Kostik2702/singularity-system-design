import type { TFunction } from 'i18next';
import type { ContractsBlock, ContractsCorruptReason } from '@/common/types/editor/store';
import type {
  ContractsAsideNotice,
  ContractsNotice,
  ContractsStartedOverNotice,
  DeletedFileKeptNotice,
  EditNotice,
  EditorNotice,
  PlainNotice,
  RejectedEditNotice,
  SchemaNotice,
  SheetAsideNotice,
} from '@/common/types/features/editor/screen/screen-notices';
import type { Project, ProjectError } from '@/common/types/storage/projects/project';
import type { WindowOnlyPart } from '@/common/types/editor/window-only-part';
import { NOTICE_KIND } from '@/common/constants/features/editor/notice-kind';
import { WINDOW_ONLY_PART } from '@/common/constants/editor/window-only-part';
import { PROJECT_ERROR_PHASE } from '@/common/constants/features/project-error-phase';
import { SCHEMA_OWNER } from '@/common/constants/storage/schema-owner';
import { MODEL_OP_ERROR } from '@/common/constants/model/model-op-error';
import { FORMAT_ERROR } from '@/common/constants/storage/format-error';
import { CONTRACTS_CORRUPT_REASON } from '@/common/constants/editor/contracts-corrupt-reason';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { CONTRACTS_READ_FAILURE } from '@/common/constants/editor/contracts-read-failure';
import { DOC_PART } from '@/common/constants/model/doc-part';
import { errorReason, ProjectOpError, projectErrorText } from '@/features/app-context';

// `tests/storage` imports the class from here
export { ProjectOpError };

const PLAIN_TEXT_KEYS = {
  [NOTICE_KIND.unsaved]: 'editor.screen.alerts.unsaved',
  [NOTICE_KIND.settings]: 'editor.screen.alerts.settings',
  [NOTICE_KIND.viewFailed]: 'app.error.title',
  [NOTICE_KIND.reverseNewerVersion]: 'editor.screen.alerts.reverseNewerVersion',
  [NOTICE_KIND.reverseUnknownForm]: 'editor.screen.alerts.reverseUnknownForm',
} as const satisfies Record<PlainNotice['kind'], string>;

// What the "unsaved" notice says of a part that is nowhere but in this window
const WINDOW_ONLY_UNSAVED_KEYS = {
  [WINDOW_ONLY_PART.schema]: 'editor.screen.alerts.unsavedSchema',
  [WINDOW_ONLY_PART.contracts]: 'editor.screen.alerts.unsavedContracts',
  [WINDOW_ONLY_PART.contractsWithSheetEdit]: 'editor.screen.alerts.unsavedContracts',
} as const satisfies Record<WindowOnlyPart, string>;

const EDIT_NOTICE_KINDS: Record<EditNotice['kind'], true> = {
  [NOTICE_KIND.rejected]: true,
  [NOTICE_KIND.noteEdgesDropped]: true,
  [NOTICE_KIND.orphanLayout]: true,
  [NOTICE_KIND.duplicateEdge]: true,
  [NOTICE_KIND.duplicateEdgeRetyped]: true,
};

function isPlainNotice(notice: EditorNotice): notice is PlainNotice {
  return Object.hasOwn(PLAIN_TEXT_KEYS, notice.kind);
}

function isContractsNotice(notice: EditorNotice): notice is ContractsNotice {
  return (
    notice.kind === NOTICE_KIND.contractsAside ||
    notice.kind === NOTICE_KIND.contractsStartedOver ||
    notice.kind === NOTICE_KIND.reverseBlocked
  );
}

function isEditNotice(notice: EditorNotice): notice is EditNotice {
  return Object.hasOwn(EDIT_NOTICE_KINDS, notice.kind);
}

function rejectedText(t: TFunction, notice: RejectedEditNotice): string {
  const { code } = notice.error;

  if (code === MODEL_OP_ERROR.emptyName) {
    return t('editor.screen.alerts.rejectedEmptyName');
  }

  if (code === MODEL_OP_ERROR.noteEdge) {
    return t('editor.screen.alerts.rejectedNoteEdge');
  }

  return t('editor.screen.alerts.rejected');
}

function contractsAsideText(t: TFunction, notice: ContractsAsideNotice): string {
  const { path, other } = notice;

  if (other === SCHEMA_OWNER.unknown) {
    return t('editor.screen.alerts.contractsAsideOther', { path });
  }

  if (other) {
    return t('editor.screen.alerts.contractsAsideOwner', { path, ...other });
  }

  return t(`editor.screen.alerts.${asideReasonKey(notice)}`, { path });
}

// A repeated key is named first: whoever puts the copy back loses the earlier entry again. Then the
// contracts of other edges, the more exact of the two left
function asideReasonKey({ hasRepeatedKey, hasDropped, isChanged }: ContractsAsideNotice) {
  if (hasRepeatedKey) {
    return 'contractsAsideRepeated';
  }

  if (hasDropped) {
    return 'contractsAsideDropped';
  }

  return isChanged ? 'contractsAsideChanged' : 'contractsAside';
}

function startedOverText(t: TFunction, notice: ContractsStartedOverNotice): string {
  const { path, other } = notice;

  return other
    ? t('editor.screen.alerts.contractsStartedOverOwner', { path, ...other })
    : t('editor.screen.alerts.contractsStartedOver', { path });
}

function contractsNoticeText(t: TFunction, notice: ContractsNotice): string {
  switch (notice.kind) {
    case NOTICE_KIND.contractsAside:
      return contractsAsideText(t, notice);
    case NOTICE_KIND.contractsStartedOver:
      return startedOverText(t, notice);
    case NOTICE_KIND.reverseBlocked:
      return t('editor.screen.alerts.reverseBlocked', { path: notice.path });
  }
}

function editNoticeText(t: TFunction, notice: EditNotice): string {
  switch (notice.kind) {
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
      return rejectedText(t, notice);
  }
}

// A repeated key is named first: whoever puts the copy back loses the earlier entry again
function sheetAsideText(t: TFunction, { name, path, hasRepeatedKey }: SheetAsideNotice): string {
  const key = hasRepeatedKey ? 'schemaAsideRepeated' : 'schemaAsideChanged';

  return t(`editor.screen.alerts.${key}`, { name, path });
}

// Without a name to give the file back its schema is not in the project
function deletedFileKeptText(t: TFunction, notice: DeletedFileKeptNotice): string {
  const { name, path, owner, file } = notice;

  if (file !== undefined) {
    return t('editor.screen.alerts.deletedFileKept', { name, path, owner, file });
  }

  if (owner === '') {
    return t('editor.screen.alerts.deletedFileKeptNameless', { name, path });
  }

  return t('editor.screen.alerts.deletedFileKeptOutsider', { name, path, owner });
}

function schemaNoticeText(t: TFunction, notice: SchemaNotice): string {
  switch (notice.kind) {
    case NOTICE_KIND.load:
      return `${t('editor.screen.alerts.load', { name: notice.name })} ${projectErrorText(t, notice.error, PROJECT_ERROR_PHASE.read)}`;
    case NOTICE_KIND.create:
    case NOTICE_KIND.rename:
    case NOTICE_KIND.delete:
      return `${t(`editor.screen.alerts.${notice.kind}`)} ${projectErrorText(t, notice.error, PROJECT_ERROR_PHASE.write)}`;
    case NOTICE_KIND.deletedFileKept:
      return deletedFileKeptText(t, notice);
    case NOTICE_KIND.sheetAside:
      return sheetAsideText(t, notice);
  }
}

export function noticeText(t: TFunction, notice: EditorNotice): string {
  if (notice.kind === NOTICE_KIND.unsaved && notice.windowOnlyPart) {
    return t(WINDOW_ONLY_UNSAVED_KEYS[notice.windowOnlyPart]);
  }

  if (isPlainNotice(notice)) {
    return t(PLAIN_TEXT_KEYS[notice.kind]);
  }

  if (isContractsNotice(notice)) {
    return contractsNoticeText(t, notice);
  }

  if (isEditNotice(notice)) {
    return editNoticeText(t, notice);
  }

  return schemaNoticeText(t, notice);
}

export function saveErrorText(t: TFunction, error: Error | null): string {
  const reason = errorReason(t, error);

  return `${t('editor.screen.alerts.save')}${reason === '' ? '' : ` ${reason}`}`;
}

/** The panel translates the reason; the `message` of the engine never goes into it. */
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

function corruptBlockOf(error: ProjectError): ContractsBlock {
  const first = error.formatErrors?.[0];
  const reason = first === undefined ? undefined : corruptReasonOf(first);

  return reason === undefined
    ? { code: CONTRACTS_READ_FAILURE.corrupt, path: error.path }
    : { code: CONTRACTS_READ_FAILURE.corrupt, path: error.path, reason };
}

function conflictOwnerOf(error: ProjectError, project: Project) {
  // An error without the id: the name is the only key, and it is not unique
  const entries = project.manifest.schemas;

  return error.ownerId === undefined
    ? entries.find((entry) => entry.name === error.ownerName)
    : entries.find((entry) => entry.id === error.ownerId);
}

function conflictBlockOf(error: ProjectError, project: Project): ContractsBlock {
  const owner = conflictOwnerOf(error, project);
  const conflict = {
    code: CONTRACTS_READ_FAILURE.conflict,
    path: error.path,
    ownerId: error.ownerId ?? owner?.id ?? error.ownerName ?? '',
  } as const;
  // A shared contracts file gets its own text, which names the schema file of the owner; with none
  // found, the old text
  const ownerFile = error.ownerFile ?? owner?.file;

  return error.clash === DOC_PART.contracts && ownerFile !== undefined
    ? { ...conflict, clash: DOC_PART.contracts, ownerFile }
    : conflict;
}

function ioBlockOf(error: ProjectError): ContractsBlock {
  const block = { code: CONTRACTS_READ_FAILURE.io, path: error.path } as const;

  if (error.code === PROJECT_ERROR.schemaNotFound || error.code === PROJECT_ERROR.unsafePath) {
    return { ...block, detail: error.code };
  }

  return block;
}

/**
 * `schema_not_found`, `unsafe_path` and every other non-format failure are `io` with the code in
 * `detail`. Pass the `project` of the read: it names who holds the path of a `conflict`.
 */
export function contractsBlockOf(error: ProjectError, project: Project): ContractsBlock {
  if (error.code === PROJECT_ERROR.contractsPathConflict) {
    return conflictBlockOf(error, project);
  }

  if (error.code === PROJECT_ERROR.corrupt) {
    return corruptBlockOf(error);
  }

  if (error.code === PROJECT_ERROR.newerVersion) {
    return { code: CONTRACTS_READ_FAILURE.newerVersion, path: error.path };
  }

  return ioBlockOf(error);
}
