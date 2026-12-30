import type { TFunction } from 'i18next';
import type { StartFailureProps } from '@/common/types/features/contracts/blocked-panel';
import type { Translate } from '@/common/types/features/contracts/translate';
import type { ProjectError } from '@/common/types/storage/projects/project';
import { I18N_NAMESPACE } from '@/common/constants/i18n/i18n-namespace';
import { PROJECT_ERROR_PHASE } from '@/common/constants/features/project-error-phase';
import { projectErrorText } from '@/features/app-context';
import { Notice } from '@/ui/components/notice';
import { PATH_SENTINEL, withPath } from './with-path';

/** Project error texts live in the main namespace, not in `contracts`. */
function mainTranslate(t: Translate): TFunction {
  return ((key: string, options?: Record<string, unknown>) =>
    t(key, { ...options, ns: I18N_NAMESPACE.translation })) as unknown as TFunction;
}

function refusalText(refusal: ProjectError, t: Translate): string {
  // A lost schema and one erased sheet file are worded the same here.
  const shown: ProjectError = { ...refusal, path: PATH_SENTINEL };

  if (refusal.isSchemaLost) {
    shown.isRemoved = true;
  }

  const phase = refusal.isReading ? PROJECT_ERROR_PHASE.read : PROJECT_ERROR_PHASE.write;

  return projectErrorText(mainTranslate(t), shown, phase);
}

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
