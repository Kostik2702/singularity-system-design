import { NOTICE_KIND } from '@/common/constants/features/editor/notice-kind';
import type {
  OpeningBar,
  OpeningBarsProps,
} from '@/common/types/features/editor/screen/frame-alerts';
import { useTranslation } from '@/i18n';
import { noticeText } from '@/features/editor/screen/errors';
import { StoreBar } from './store-bar';

/** Top to bottom: the loss of content stands above the loss of places. */
const openingBars: readonly OpeningBar[] = [
  { kind: NOTICE_KIND.noteEdgesDropped, closed: new WeakSet() },
  { kind: NOTICE_KIND.orphanLayout, closed: new WeakSet() },
];

export function OpeningBars({ store, opened }: OpeningBarsProps) {
  const { t } = useTranslation();

  return openingBars.map(({ kind, closed }) => {
    const count = opened?.[kind] ?? 0;

    return count > 0 ? (
      <StoreBar key={kind} store={store} closed={closed}>
        {noticeText(t, { kind, count })}
      </StoreBar>
    ) : null;
  });
}
