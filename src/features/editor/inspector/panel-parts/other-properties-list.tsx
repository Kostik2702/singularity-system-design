import type { OtherPropertiesProps } from '../../../../common/types/features/editor/panel-parts';
import { useTranslation } from '../../../../i18n';

export function OtherProperties({ items }: OtherPropertiesProps) {
  const { t } = useTranslation();

  if (items.length === 0) {
    return null;
  }

  return (
    <section
      aria-labelledby="inspector-other-title"
      data-testid="inspector-other"
      className="flex flex-col gap-1 border-t border-border pt-3"
    >
      <h3 id="inspector-other-title" className="text-caption font-semibold text-muted">
        {t('editor.inspector.otherProps')}
      </h3>
      <span className="text-caption text-faint">{t('editor.inspector.otherPropsReadOnly')}</span>
      {/* tabIndex: a scrolling region must be reachable by keyboard */}
      <dl
        tabIndex={0}
        className="m-0 flex max-h-56 flex-col gap-1.5 overflow-auto rounded-md focus-visible:outline-2 focus-visible:outline-accent"
      >
        {items.map((item) => (
          <div key={`${item.origin}:${item.key}`} className="flex min-w-0 flex-col">
            <dt className="font-mono text-mono break-words text-muted">{item.key}</dt>
            <dd className="m-0 font-mono text-mono break-words whitespace-pre-wrap text-text">
              {item.text}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
