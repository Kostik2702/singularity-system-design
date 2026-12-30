import { useBeyondLimit } from '@/canvas';
import type { EditorStore } from '@/common/types/editor/store';
import type { OpeningBarsProps } from '@/common/types/features/editor/screen/frame-alerts';
import { useTranslation } from '@/i18n';
import { StoreBar } from './store-bar';

const closedLimitBars = new WeakSet<EditorStore>();

export function SheetLimitBar({ store }: Pick<OpeningBarsProps, 'store'>) {
  const { t } = useTranslation();
  // The number, not the layout: drawn again only when the number changes
  const count = useBeyondLimit(store);

  if (count === 0) {
    return null;
  }

  return (
    <StoreBar store={store} closed={closedLimitBars}>
      {t('editor.screen.alerts.beyondLimit', { count })}
    </StoreBar>
  );
}
