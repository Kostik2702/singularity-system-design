import { NOTICE_KIND } from '../../../../common/constants/features/notice-kind';
import type {
  OpeningBar,
  OpeningBarsProps,
} from '../../../../common/types/features/editor/frame-alerts';
import { useTranslation } from '../../../../i18n';
import { noticeText } from '../errors';
import { StoreBar } from './store-bar';

/** What the opening of a schema left out, top to bottom: the loss of content above that of places (SSD-186). */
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
