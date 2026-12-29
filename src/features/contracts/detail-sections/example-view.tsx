import type { DetailExampleViewProps } from '../../../common/types/features/contracts/contract-detail';
import { CodeBlock } from '../../../ui/components/code-block';
import { Icon } from '../../../ui/components/icon';

function isJson(text: string): boolean {
  try {
    JSON.parse(text);

    return true;
  } catch {
    return false;
  }
}

export function ExampleView({ item, t, names }: DetailExampleViewProps) {
  return (
    <div className="flex flex-col gap-1">
      <CodeBlock
        code={item.text}
        caption={t(item.caption)}
        label={isJson(item.text) ? 'json' : undefined}
        copyLabel={t('copy')}
        copyName={t('copyNamed', { label: names.get(item) ?? '' })}
        copiedLabel={t('copied')}
        copyFailedLabel={t('copyFailed')}
        codeLabel={t(item.caption)}
      />
      {!isJson(item.text) && (
        <span className="inline-flex items-center gap-1 text-caption text-warning">
          <Icon name="warning" size="xs" aria-hidden="true" />
          {t('mark.exampleNotJson')}
        </span>
      )}
    </div>
  );
}
