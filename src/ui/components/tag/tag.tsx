import type { TagTone, TagProps } from '@/common/types/ui/components/tag';
import { joinClassNames } from '@/ui/components/styles';

const toneClass: Record<TagTone, string> = {
  neutral: 'border-border text-muted',
  success: 'border-success/45 text-success-text',
  danger: 'border-danger/45 text-danger',
  accent: 'border-accent/45 text-accent-text',
  warning: 'border-warning/45 text-warning',
};

export function Tag({ tone = 'neutral', shouldWrap = false, className, ...rest }: TagProps) {
  return (
    <span
      {...rest}
      data-tone={tone}
      className={joinClassNames(
        'inline-flex items-center rounded-sm border px-1.5 font-mono text-mono font-medium',
        // A wrapped tag has 16px lines, so that on one line it is 18px high, as a plain one
        shouldWrap
          ? 'min-h-4.5 max-w-full leading-4 wrap-anywhere'
          : 'h-4.5 shrink-0 leading-none whitespace-nowrap',
        toneClass[tone],
        className,
      )}
    />
  );
}
