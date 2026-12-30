import type { IconName } from '@/common/types/ui/components/icon';
import type {
  NoticeTone,
  NoticeProps,
  NoticeBarClasses,
  NoticePanelClasses,
} from '@/common/types/ui/components/notice';
import { IconButton } from '@/ui/components/icon-button';
import { CONTROL_SIZE_PX } from '@/ui/components/icon-button/size';
import { Icon } from '@/ui/components/icon';
import { joinClassNames } from '@/ui/components/styles';

const DISMISS_PX = CONTROL_SIZE_PX.xs;

const toneIcon: Record<NoticeTone, IconName | null> = {
  danger: 'warning',
  warning: 'warning',
  info: 'info',
  neutral: null,
};

const barTone: Record<NoticeTone, NoticeBarClasses> = {
  danger: { border: 'border-danger', text: 'text-danger' },
  warning: { border: 'border-warning', text: 'text-warning' },
  info: { border: 'border-accent', text: 'text-text' },
  neutral: { border: 'border-border', text: 'text-muted' },
};

const inlineTone: Record<NoticeTone, string> = {
  danger: 'border-danger/45 text-danger',
  warning: 'border-warning/45 text-warning',
  info: 'border-accent/45 bg-accent/8 text-text',
  neutral: 'border-border text-muted',
};

const panelTone: Record<NoticeTone, NoticePanelClasses> = {
  danger: {
    box: 'border-danger/45 bg-[color-mix(in_srgb,var(--color-danger)_7%,var(--color-panel))]',
    icon: 'text-danger',
  },
  warning: {
    box: 'border-warning/45 bg-[color-mix(in_srgb,var(--color-warning)_7%,var(--color-panel))]',
    icon: 'text-warning',
  },
  info: {
    box: 'border-accent/45 bg-[color-mix(in_srgb,var(--color-accent)_7%,var(--color-panel))]',
    icon: 'text-accent',
  },
  neutral: { box: 'border-border bg-panel', icon: 'text-muted' },
};

export function Notice(props: NoticeProps) {
  const { tone = 'neutral', view = 'inline', hasIcon = true } = props;
  const iconName = hasIcon ? toneIcon[tone] : null;

  // Views are drawn by functions, not components: React keeps the node when the view changes
  if (view === 'bar') {
    return barNotice(props, tone, iconName);
  }

  if (view === 'inline') {
    return inlineNotice(props, tone, iconName);
  }

  return panelNotice(props, tone, iconName);
}

function barNotice(
  { children, actions, onDismiss, dismissLabel, className }: NoticeProps,
  tone: NoticeTone,
  iconName: IconName | null,
) {
  const toneClasses = barTone[tone];
  const hasFailed = tone === 'danger';
  const iconClass = hasFailed ? 'forced-colors:hidden' : undefined;
  const dismissName = dismissLabel ?? '';

  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={joinClassNames(
        `flex items-center gap-2 border-b ${toneClasses.border} bg-panel px-3 py-1.5 text-body [overflow-wrap:anywhere] ${toneClasses.text}`,
        actions ? 'flex-wrap' : undefined,
        hasFailed ? 'forced-colors:border-l-6' : undefined,
        className,
      )}
    >
      {iconName ? <Icon name={iconName} size="xs" className={iconClass} /> : null}
      {/*
        In forced colours red and yellow look the same, so the red bar always gets its own mark:
        `info` upside down reads as "!" in a circle.
      */}
      {hasFailed ? (
        <Icon name="info" size="xs" className="hidden rotate-180 forced-colors:block" />
      ) : null}
      <span className={joinClassNames('min-w-0 flex-1', actions ? 'basis-50' : undefined)}>
        {children}
      </span>
      {actions}
      {onDismiss ? (
        <IconButton icon="close" size={DISMISS_PX} aria-label={dismissName} onClick={onDismiss} />
      ) : null}
    </div>
  );
}

function inlineNotice(
  { children, className }: NoticeProps,
  tone: NoticeTone,
  iconName: IconName | null,
) {
  const iconClass = tone === 'info' ? 'text-accent' : undefined;

  return (
    <div
      className={joinClassNames(
        `flex items-start gap-2 rounded-md border px-2.5 py-2 text-caption ${inlineTone[tone]}`,
        className,
      )}
    >
      {iconName ? <Icon name={iconName} className={iconClass} /> : null}
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </div>
  );
}

function panelNotice(
  { children, title, actions, className }: NoticeProps,
  tone: NoticeTone,
  iconName: IconName | null,
) {
  return (
    <div
      className={joinClassNames(
        `flex items-start gap-2.5 rounded-lg border p-3.5 ${panelTone[tone].box}`,
        className,
      )}
    >
      {iconName ? (
        <Icon name={iconName} className={joinClassNames('mt-0.5', panelTone[tone].icon)} />
      ) : null}
      <div className="flex min-w-0 flex-col gap-2">
        {title ? <div className="text-body font-semibold text-text">{title}</div> : null}
        <div className="text-caption text-muted [overflow-wrap:anywhere]">{children}</div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
    </div>
  );
}
