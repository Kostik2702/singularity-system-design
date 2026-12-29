import type { StatusBarContent } from '../../../common/types/features/editor/status-bar';
import { useTranslation } from '../../../i18n';
import { Button } from '../../../ui/components/button';
import { IconButton } from '../../../ui/components/icon-button';

const ZOOM_BUTTON_SIZE_PX = 24;

/** The right end of the bar: the zoom of the sheet, or the way back from the contracts view. */
export function BarActions(props: StatusBarContent) {
  const { t } = useTranslation();

  if (props.summary !== undefined) {
    return <span data-testid="esc-hint">{props.escHint}</span>;
  }

  return (
    <div className="flex items-center gap-1">
      <IconButton
        icon="minus"
        size={ZOOM_BUTTON_SIZE_PX}
        aria-label={t('editor.status.zoomOut')}
        data-testid="zoom-out"
        radius="sm"
        disabled={!props.canZoomOut}
        onClick={props.onZoomOut}
      />
      <span data-testid="zoom-level" className="min-w-10 text-center text-text">
        {Math.round(props.zoomPercent)}%
      </span>
      <IconButton
        icon="plus"
        size={ZOOM_BUTTON_SIZE_PX}
        aria-label={t('editor.status.zoomIn')}
        data-testid="zoom-in"
        radius="sm"
        disabled={!props.canZoomIn}
        onClick={props.onZoomIn}
      />
      <Button variant="quiet" size="xs" radius="sm" onClick={props.onFit}>
        {t('editor.status.fitView')}
      </Button>
    </div>
  );
}
