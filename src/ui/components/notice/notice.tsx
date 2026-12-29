import type { IconName } from '@/common/types/ui/icon';
import type {
  NoticeTone,
  NoticeProps,
  NoticeBarClasses,
  NoticePanelClasses,
} from '@/common/types/ui/notice';
import { IconButton } from '@/ui/components/icon-button';
import { CONTROL_SIZE_PX } from '@/ui/components/icon-button/size';
import { Icon } from '@/ui/components/icon';
import { cx } from '@/ui/components/styles';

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

/**
 * Сообщение с тоном. bar - полоса во всю ширину с нижней рамкой (role="alert" у danger, у
 * остальных role="status"); inline - сообщение у поля, role не задаётся; panel - панель с
 * заголовком, текстом и слотом actions. Значок по тону: warning, warning, info, у neutral нет;
 * showIcon={false} его отключает. В режиме forced-colors у полосы danger вместо него круг с «!»
 * (и при showIcon={false}) и черта слева. Слово шире сообщения переносится в любом виде.
 */
export function Notice(props: NoticeProps) {
  const { tone = 'neutral', view = 'inline', showIcon = true } = props;
  const iconName = showIcon ? toneIcon[tone] : null;

  // Виды рисуются функциями, а не компонентами: при смене вида React сохраняет узел.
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
  const t = barTone[tone];
  const failed = tone === 'danger';
  const iconClass = failed ? 'forced-colors:hidden' : undefined;
  const dismissName = dismissLabel ?? '';

  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cx(
        `flex items-center gap-2 border-b ${t.border} bg-panel px-3 py-1.5 text-body [overflow-wrap:anywhere] ${t.text}`,
        actions ? 'flex-wrap' : undefined,
        failed ? 'forced-colors:border-l-6' : undefined,
        className,
      )}
    >
      {iconName ? <Icon name={iconName} size="xs" className={iconClass} /> : null}
      {/* In forced colours red and yellow look the same, so the red bar always gets its own mark:
          `info` upside down reads as "!" in a circle. */}
      {failed ? (
        <Icon name="info" size="xs" className="hidden rotate-180 forced-colors:block" />
      ) : null}
      <span className={cx('min-w-0 flex-1', actions ? 'basis-50' : undefined)}>{children}</span>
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
      className={cx(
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
      className={cx(
        `flex items-start gap-2.5 rounded-lg border p-3.5 ${panelTone[tone].box}`,
        className,
      )}
    >
      {iconName ? <Icon name={iconName} className={cx('mt-0.5', panelTone[tone].icon)} /> : null}
      <div className="flex min-w-0 flex-col gap-2">
        {title ? <div className="text-body font-semibold text-text">{title}</div> : null}
        <div className="text-caption text-muted [overflow-wrap:anywhere]">{children}</div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
    </div>
  );
}
