import type { TFunction } from 'i18next';
import type { StartFailureProps } from '../../../common/types/features/contracts/blocked-panel';
import type { Translate } from '../../../common/types/features/contracts/translate';
import type { ProjectError } from '../../../common/types/storage/project';
import { I18N_NAMESPACE } from '../../../common/constants/i18n/i18n-namespace';
import { PROJECT_ERROR_PHASE } from '../../../common/constants/features/project-error-phase';
import { projectErrorText } from '../../app-context';
import { Notice } from '../../../ui/components/notice';
import { PATH_SENTINEL, withPath } from './with-path';

/** Тексты ошибок проекта лежат в основном пространстве, а не в `contracts`. */
function mainT(t: Translate): TFunction {
  return ((key: string, options?: Record<string, unknown>) =>
    t(key, { ...options, ns: I18N_NAMESPACE.translation })) as unknown as TFunction;
}

/** The refusal in the words of the project errors, its path still to be put in as markup. */
function refusalText(refusal: ProjectError, t: Translate): string {
  // пропажу схемы и один стёртый файл листа здесь называют одними словами (G-29)
  const shown: ProjectError = { ...refusal, path: PATH_SENTINEL };

  if (refusal.schemaLost) {
    shown.removed = true;
  }

  const phase = refusal.reading ? PROJECT_ERROR_PHASE.read : PROJECT_ERROR_PHASE.write;

  return projectErrorText(mainT(t), shown, phase);
}

/** Why "Start over" did not come about: the reason of a refusal, or the folder to check. */
export function StartFailure({ refusal, path, t }: StartFailureProps) {
  const reason = refusal ?? null;

  return (
    <Notice view="inline" tone="danger">
      {reason === null
        ? withPath(t('startOver.failed', { path: PATH_SENTINEL }), path)
        : withPath(refusalText(reason, t), reason.path)}
    </Notice>
  );
}
