import type { TFunction } from 'i18next';
import { EXPORT_STAGE } from '@/common/constants/features/export/export-stage';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { CONTRACTS_NAMESPACE } from '@/i18n';
import { errorReason, failedPathText, ProjectOpError } from '@/features/app-context';
import { ExportError } from './export-files';

export function exportFailureText(t: TFunction, cause: unknown): string {
  if (!(cause instanceof ExportError)) {
    return t('export.result.failure');
  }

  if (cause.contracts !== undefined) {
    const blocked = t('exportBlocked', {
      ns: CONTRACTS_NAMESPACE,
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

  // Another project in the folder, reserved words in a schema file or a file that holds something
  // else: the file is not damaged, the reason is told in its own words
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

  return refused?.formatErrors?.every((formatError) => formatError.reserved) === true;
}
