import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react';
import type { EditorStore } from '../../common/types/editor/store';
import type {
  Announcement,
  AnnouncementAction,
} from '../../common/types/features/contracts/announcer';
import { Button } from '../../ui/components/button';

/** FR-5: отмена и повтор вида контрактов - только диктору; новый `id` - новый шаг. */
export function useStepsHeard(
  said: { id: number; text: string } | null | undefined,
  announce: (text: string, action?: AnnouncementAction, quiet?: boolean) => void,
): void {
  const heard = useRef(said?.id);

  useEffect(() => {
    if (!said || said.id === heard.current) {
      return;
    }

    heard.current = said.id;
    announce(said.text, undefined, true);
  }, [said, announce]);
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

function ActionButton({
  action,
  onRun,
  onFocusLost,
}: {
  action: AnnouncementAction;
  onRun: (action: AnnouncementAction) => void;
  onFocusLost: (action: AnnouncementAction) => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const lost = useEffectEvent(() => onFocusLost(action));

  // Кнопка исчезает вместе с объявлением; фокус, стоявший на ней, иначе уходит на body (SSD-808, G-12).
  useLayoutEffect(() => {
    const button = ref.current;

    return () => {
      if (document.activeElement === button) {
        lost();
      }
    };
  }, []);

  return (
    <Button ref={ref} size="xs" variant="quiet" onClick={() => onRun(action)}>
      {action.label}
    </Button>
  );
}

/** Объявление в строке состояния; `quiet` - только диктору (SSD-808, G-6). */
export function StatusLine({
  announcement,
  onRun,
  onFocusLost,
}: {
  announcement: Announcement;
  onRun: (action: AnnouncementAction) => void;
  onFocusLost: (action: AnnouncementAction) => void;
}) {
  return (
    <span
      data-testid="contracts-announcement"
      // в объявлении имя контракта: длинное без пробелов переносится, а не растягивает вид
      className={announcement.quiet ? 'sr-only' : 'min-w-0 wrap-anywhere'}
    >
      {announcement.text}
      {announcement.action === undefined ? null : (
        <ActionButton action={announcement.action} onRun={onRun} onFocusLost={onFocusLost} />
      )}
    </span>
  );
}
