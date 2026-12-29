import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react';
import type { EditorStore } from '../../../common/types/editor/store';
import type {
  AnnouncementAction,
  Announcer,
  HistoryStepNotice,
} from '../../../common/types/features/contracts/announcer';

/** FR-5: отмена и повтор вида контрактов - только диктору; новый `id` - новый шаг. */
export function useStepsHeard(
  said: HistoryStepNotice | null | undefined,
  announceQuietly: Announcer['announceQuietly'],
): void {
  const heard = useRef(said?.id);

  useEffect(() => {
    if (!said || said.id === heard.current) {
      return;
    }

    heard.current = said.id;
    announceQuietly(said.text);
  }, [said, announceQuietly]);
}

/**
 * FR-1: «Отменить» видно, пока названный шаг последний. Подписка читает две отметки стора и без перемены ничего не
 * перерисовывает; убранное объявление не оживает, когда повтор вернёт те же отметки.
 */
export function useStandingAction(
  store: EditorStore,
  action: AnnouncementAction | undefined,
  dismiss: () => void,
): void {
  useLayoutEffect(() => {
    const stands = action?.stands;

    if (stands === undefined) {
      return;
    }

    const check = () => {
      if (!stands()) {
        dismiss();
      }
    };

    check();

    return store.subscribe(check);
  }, [store, action, dismiss]);
}

/**
 * Фокус, исчезнувший вместе с кнопкой объявления: кнопка сообщает о себе, `refocus` выполняется после той же
 * фиксации, когда список уже показывает итог действия.
 */
export function useLostFocus(
  refocus: (lost: AnnouncementAction) => void,
): (lost: AnnouncementAction) => void {
  const pending = useRef<AnnouncementAction | null>(null);
  const run = useEffectEvent(refocus);

  useLayoutEffect(() => {
    const lost = pending.current;

    if (lost === null) {
      return;
    }

    pending.current = null;
    run(lost);
  });

  return useCallback((lost) => {
    pending.current = lost;
  }, []);
}
