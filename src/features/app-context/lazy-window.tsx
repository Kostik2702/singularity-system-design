import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { LAZY_PHASE } from '../../common/constants/features/lazy-phase';
import { useTranslation } from '../../i18n';
import { Button } from '../../ui/components/button';
import { Dialog } from '../../ui/components/dialog';
import type {
  FailedWindowProps,
  LazyWindowAnswer,
  LazyWindowPhase,
  LazyWindowProps,
  WindowCodeRead,
} from '../../common/types/features/app-context/lazy-window';
import { KEYBOARD_KEY } from '../../common/constants/shared/keyboard-key';
import { DOM_EVENT } from '../../common/constants/shared/dom-event';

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
  const [phase, setPhase] = useState<LazyWindowPhase>(LAZY_PHASE.idle);

  if (!open && phase !== LAZY_PHASE.idle) {
    setPhase(LAZY_PHASE.idle);
  }

  const code = loaded.get(load) as M | undefined;
  const isAwaited = phase === LAZY_PHASE.idle || phase === LAZY_PHASE.retrying;
  const loading = open && code === undefined && isAwaited;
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

    return readWindowCode({ load, phase, setPhase, layer, retry, close });
  }, [loading, phase, load]);

  useEffect(() => {
    if (!covering) {
      return;
    }

    return holdCoveredKeys(layer, close);
  }, [covering]);

  useEffect(() => moveOnAfter(phase, retry, setPhase), [phase]);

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
      <FailedWindow
        title={title}
        phase={phase}
        retryRef={retry}
        onRetry={() => setPhase(LAZY_PHASE.retrying)}
        onDismiss={() => {
          setPhase(LAZY_PHASE.idle);
          onClose();
        }}
      />
    </>
  );
}

/** The window that stands there when the code does not come. */
function FailedWindow({ title, phase, retryRef, onRetry, onDismiss }: FailedWindowProps) {
  const { t } = useTranslation();

  return (
    <Dialog
      open={phase === LAZY_PHASE.failed || phase === LAZY_PHASE.retrying}
      onOpenChange={(next) => {
        if (!next) {
          onDismiss();
        }
      }}
      title={title}
      description={<span className="text-text">{t('common.windowLoadFailed')}</span>}
      data-testid="window-failed"
      actions={
        <>
          <Button variant="quiet" onKeyDown={ignoreRepeat} onClick={onDismiss}>
            {t('common.close')}
          </Button>
          <Button
            ref={retryRef}
            variant="primary"
            aria-disabled={phase === LAZY_PHASE.retrying}
            onKeyDown={ignoreRepeat}
            onClick={onRetry}
          >
            {t('app.error.retry')}
          </Button>
        </>
      }
    />
  );
}

/** Reads the code and shows the answer; returns how to stop waiting for it. */
function readWindowCode<M>(read: WindowCodeRead<M>): () => void {
  const { load, phase } = read;
  // closed or gone: the answer does nothing, the code is still remembered
  let gone = false;
  const answer = (next: LazyWindowAnswer) => {
    if (!gone) {
      showAnswer(read, next);
    }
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
}

/** Shows the answer, unless another window is open by now: then the opening is cancelled (G-9). */
function showAnswer<M>(
  { setPhase, layer, retry, close }: WindowCodeRead<M>,
  next: LazyWindowAnswer,
): void {
  if (!otherWindow(layer.current, retry.current)) {
    return setPhase(next);
  }

  // a code that came is drawn closed
  setPhase(next === LAZY_PHASE.failed ? LAZY_PHASE.idle : LAZY_PHASE.ready);
  close.current();
}

/** While the clear layer stands: Escape closes, other keys that would act on the page are held. */
function holdCoveredKeys(
  layer: RefObject<HTMLDivElement | null>,
  close: RefObject<() => void>,
): () => void {
  // the layer takes no focus, so the keys still reach the page under it
  const onKey = (event: globalThis.KeyboardEvent) => {
    if (otherWindow(layer.current, null)) {
      return;
    }

    if (event.key === KEYBOARD_KEY.escape) {
      close.current();
    } else if (
      !([KEYBOARD_KEY.tab, KEYBOARD_KEY.enter, KEYBOARD_KEY.space] as string[]).includes(event.key)
    ) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
  };

  window.addEventListener(DOM_EVENT.keydown, onKey, true);

  return () => window.removeEventListener(DOM_EVENT.keydown, onKey, true);
}

/** The steps that wait for the window of the refusal: the focus on "Try again", the swap for the window. */
function moveOnAfter(
  phase: LazyWindowPhase,
  retry: RefObject<HTMLButtonElement | null>,
  setPhase: (next: LazyWindowPhase) => void,
): (() => void) | undefined {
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
}
