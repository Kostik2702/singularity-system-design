import type { StampCellProps } from '../../../common/types/features/sheet-stamp/title-block';

export function StampCell({ label, value, testId, className }: StampCellProps) {
  return (
    <div className={`min-w-0 border-border px-2.5 py-1.5 ${className}`}>
      <dt className="text-key text-faint">{label}</dt>
      <dd data-testid={testId} title={value} className="truncate text-caption text-text">
        {value}
      </dd>
    </div>
  );
}
