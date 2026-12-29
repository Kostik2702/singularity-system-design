import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from '../../i18n';
import { Button } from '../../ui/components/button';
import { Dialog } from '../../ui/components/dialog';
import type { LazyWindowProps } from '../../common/types/features/app-context/lazy-window';
import { KEYBOARD_KEY } from '../../common/constants/shared/keyboard-key';
import type { ValueOf } from '../../common/types/shared/value-of';
import { DOM_EVENT } from '../../common/constants/shared/dom-event';

/** The phases of a window that is loaded on demand. */
const LAZY_PHASE = {
  idle: 'idle',
  failed: 'failed',
  retrying: 'retrying',
  swap: 'swap',
  ready: 'ready',
} as const;

/** The code that came: a later opening, on any screen, neither reads nor waits. */
const loaded = new WeakMap<() => Promise<unknown>, unknown>();

/** A held Enter or space does not press a button of the window of the refusal (G-10). */
const ignoreRepeat = (event: KeyboardEvent) => {
  if (event.repeat && (event.key === KEYBOARD_KEY.enter || event.key === KEYBOARD_KEY.space)) {
    event.preventDefault();
  }
};

/** A window other than the layer and the window of the refusal, which holds `retry`, is open (G-9). */
const otherWindow = (layer: Element | null, retry: Element | null) =>
  [...document.querySelectorAll('[role="dialog"]')].some(
    (el) => el !== layer && !el.contains(retry),
  );

/**
 * A window whose code is read at its first opening (SSD-920). While the code comes, a clear layer closes the page
 * to the mouse and the keys; if it does not come, a small window stands there with "Try again" and "Close". Once
 * the code is here the window stays mounted, `open` or not, so it keeps what was chosen in it.
 */
export function LazyWindow<M>({ open, onClose, title, load, children }: LazyWindowProps<M>) {
  const { t } = useTranslation();
  // `swap`: the window of the refusal gives the focus back before the window that came takes it.
  const [phase, setPhase] = useState<ValueOf<typeof LAZY_PHASE>>(LAZY_PHASE.idle);

  if (!open && phase !== LAZY_PHASE.idle) {
    setPhase(LAZY_PHASE.idle);
  }

  const code = loaded.get(load) as M | undefined;
  const loading =
    open && code === undefined && (phase === LAZY_PHASE.idle || phase === LAZY_PHASE.retrying);
  const covering = loading && phase === LAZY_PHASE.idle;
  const layer = useRef<HTMLDivElement>(null);
  const retry = useRef<HTMLButtonElement>(null);
  const close = useRef(onClose);

  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    if (!loading) {
      return;
    }

    // closed or gone: the answer does nothing, the code is still remembered
    let gone = false;
    /** Shows the answer, unless another window is open by now: then the opening is cancelled (G-9). */
    const answer = (
      next: typeof LAZY_PHASE.failed | typeof LAZY_PHASE.swap | typeof LAZY_PHASE.ready,
    ) => {
      if (gone) {
        return;
      }

      if (!otherWindow(layer.current, retry.current)) {
        return setPhase(next);
      }

      // a code that came is drawn closed
      setPhase(next === LAZY_PHASE.failed ? LAZY_PHASE.idle : LAZY_PHASE.ready);
      close.current();
    };

    load().then(
      (module) => {
        loaded.set(load, module);
        answer(phase === LAZY_PHASE.retrying ? LAZY_PHASE.swap : LAZY_PHASE.ready);
      },
      () => answer(LAZY_PHASE.failed),
    );

    return () => {
      gone = true;
    };
  }, [loading, phase, load]);

  useEffect(() => {
    if (!covering) {
      return;
    }

    // the layer takes no focus, so the keys still reach the page under it
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (otherWindow(layer.current, null)) {
        return;
      }

      if (event.key === KEYBOARD_KEY.escape) {
        close.current();
      } else if (
        !([KEYBOARD_KEY.tab, KEYBOARD_KEY.enter, KEYBOARD_KEY.space] as string[]).includes(
          event.key,
        )
      ) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
    };

    window.addEventListener(DOM_EVENT.keydown, onKey, true);

    return () => window.removeEventListener(DOM_EVENT.keydown, onKey, true);
  }, [covering]);

  useEffect(() => {
    if (phase === LAZY_PHASE.failed) {
      // after the window of the refusal took the focus itself, and remembered where it was
      const timer = setTimeout(() => retry.current?.focus(), 0);

      return () => clearTimeout(timer);
    }

    if (phase === LAZY_PHASE.swap) {
      // two ticks: the window of the refusal gives the focus back after the first one
      let timer = setTimeout(() => {
        timer = setTimeout(() => setPhase(LAZY_PHASE.ready), 0);
      }, 0);

      return () => clearTimeout(timer);
    }
  }, [phase]);

  if (code !== undefined && phase !== LAZY_PHASE.swap) {
    return children(code);
  }

  return (
    <>
      {covering
        ? createPortal(
            <div
              ref={layer}
              role="dialog"
              aria-modal="true"
              aria-label={t('app.loading')}
              data-testid="window-pending"
              className="fixed inset-0 z-50"
              onMouseDown={(event) => event.preventDefault()}
            />,
            document.body,
          )
        : null}
      <Dialog
        open={phase === LAZY_PHASE.failed || phase === LAZY_PHASE.retrying}
        onOpenChange={(next) => {
          if (next) {
            return;
          }

          setPhase(LAZY_PHASE.idle);
          onClose();
        }}
        title={title}
        description={<span className="text-text">{t('common.windowLoadFailed')}</span>}
        data-testid="window-failed"
        actions={
          <>
            <Button
              variant="quiet"
              onKeyDown={ignoreRepeat}
              onClick={() => {
                setPhase(LAZY_PHASE.idle);
                onClose();
              }}
            >
              {t('common.close')}
            </Button>
            <Button
              ref={retry}
              variant="primary"
              aria-disabled={phase === LAZY_PHASE.retrying}
              onKeyDown={ignoreRepeat}
              onClick={() => setPhase(LAZY_PHASE.retrying)}
            >
              {t('app.error.retry')}
            </Button>
          </>
        }
      />
    </>
  );
}
