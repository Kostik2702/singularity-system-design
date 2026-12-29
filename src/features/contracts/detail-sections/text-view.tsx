import type { DetailTextViewProps } from '../../../common/types/features/contracts/contract-detail';
import { Tag } from '../../../ui/components/tag';

export function TextView({ item, t }: DetailTextViewProps) {
  return (
    <p className="m-0 text-body">
      <span className="text-caption text-faint">{t(item.label)}: </span>
      {item.mono ? (
        <Tag wrap={item.wrap}>{item.text}</Tag>
      ) : (
        <span className="whitespace-pre-wrap">{item.text}</span>
      )}
    </p>
  );
}
