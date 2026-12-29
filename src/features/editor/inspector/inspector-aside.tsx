import type { InspectorAsideProps } from '../../../common/types/features/editor/inspector-aside';
import { useTranslation } from '../../../i18n';

const panelClass = 'flex min-w-75 flex-1 flex-col gap-3.5 border-l border-border bg-panel p-3';

export function InspectorAside({ mode, children }: InspectorAsideProps) {
  const { t } = useTranslation();

  return (
    <aside
      aria-label={t('editor.inspector.label')}
      className={panelClass}
      data-testid="inspector"
      data-mode={mode}
    >
      {children}
    </aside>
  );
}
