import type { TFunction } from 'i18next';
import { EXPORT_STAGE } from '../../common/constants/features/export-stage';
import { PROJECT_ERROR } from '../../common/constants/storage/project-error';
import { CONTRACTS_NS } from '../../i18n';
import { errorReason, failedPathText, ProjectOpError } from '../app-context';
import { ExportError } from './export-files';

/** What the window says of a failed export. */
export function exportFailureText(t: TFunction, cause: unknown): string {
  if (!(cause instanceof ExportError)) {
    return t('export.result.failure');
  }

  if (cause.contracts !== undefined) {
    const blocked = t('exportBlocked', {
      ns: CONTRACTS_NS,
      schema: cause.contracts.schemaName,
      path: cause.path,
    });

    return `${t('export.result.failure')} ${blocked}`;
  }

  if (cause.kind === EXPORT_STAGE.load) {
    return `${t('export.result.failure')} ${t('export.result.loadFailed')}`;
  }

  if (cause.kind === EXPORT_STAGE.render) {
    return `${t('export.result.failure')} ${cause.path}`;
  }

  // another project in the folder (SSD-799), reserved words in a schema file (SSD-201) or a file that holds
  // something else (SSD-790): the file is not damaged, the reason is told in its own words
  if (hasOwnReason(cause)) {
    return `${t('export.result.failure')} ${errorReason(t, cause.cause)}`;
  }

  return `${t('export.result.failure')} ${failedPathText(t, cause.kind, cause.path)}`;
}

function hasOwnReason({ cause }: Error): boolean {
  const refused = cause instanceof ProjectOpError ? cause.projectError : null;

  if (refused?.code === PROJECT_ERROR.projectMismatch || refused?.holds !== undefined) {
    return true;
  }

  return refused?.formatErrors?.every((e) => e.reserved) === true;
}
