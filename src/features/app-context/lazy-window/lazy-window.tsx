import { useEffect, useRef, useState, type RefObject } from 'react';
import { LAZY_PHASE } from '@/common/constants/features/lazy-phase';
import { DOM_SELECTOR } from '@/common/constants/shared/dom-selector';
import { useTranslation } from '@/i18n';
import type {
  LazyWindowAnswer,
  LazyWindowPhase,
  LazyWindowProps,
  WindowCodeRead,
} from '@/common/types/features/app-context/lazy-window';
import { KEYBOARD_KEY } from '@/common/constants/shared/keyboard-key';
import { DOM_EVENT } from '@/common/constants/shared/dom-event';
import { FailedWindow } from './failed-window';
import { PendingLayer } from './pending-layer';

/** The code that came: a later opening, on any screen, neither reads nor waits. */
const loaded = new WeakMap<() => Promise<unknown>, unknown>();

/** A window other than the layer and the window of the refusal, which holds `retry`, is open. */
function isOtherWindow(layer: Element | null, retry: Element | null) {
  return [...document.querySelectorAll(DOM_SELECTOR.dialog)].some(
    (element) => element !== layer && !element.contains(retry),
  );
}

/**
 * Its code is read at the first opening: a clear layer closes the page meanwhile, and a small
 * window with "Try again" and "Close" stands there if the code does not come. Once here the window
 * stays mounted, `open` or not, so it keeps what was chosen in it.
 */
export function LazyWindow<Module>({
  open,
  onClose,
  title,
  load,
  children,
}: LazyWindowProps<Module>) {
  const { t } = useTranslation();
  // `swap`: the window of the refusal gives the focus back before the window that came takes it.
  const [phase, setPhase] = useState<LazyWindowPhase>(LAZY_PHASE.idle);

  if (!open && phase !== LAZY_PHASE.idle) {
    setPhase(LAZY_PHASE.idle);
  }

  const code = loaded.get(load) as Module | undefined;
  const isAwaited = phase === LAZY_PHASE.idle || phase === LAZY_PHASE.retrying;
  const isLoading = open && code === undefined && isAwaited;
  const isCovering = isLoading && phase === LAZY_PHASE.idle;
  const layer = useRef<HTMLDivElement>(null);
  const retry = useRef<HTMLButtonElement>(null);
  const close = useRef(onClose);

  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    if (!isLoading) {
      return;
    }

    return readWindowCode({ load, phase, setPhase, layer, retry, close });
  }, [isLoading, phase, load]);

  useEffect(() => {
    if (!isCovering) {
      return;
    }

    return holdCoveredKeys(layer, close);
  }, [isCovering]);

  useEffect(() => moveOnAfter(phase, retry, setPhase), [phase]);

  function handleRetry() {
    setPhase(LAZY_PHASE.retrying);
  }

  function handleDismiss() {
    setPhase(LAZY_PHASE.idle);
    onClose();
  }

  if (code !== undefined && phase !== LAZY_PHASE.swap) {
    return children(code);
  }

  return (
    <>
      {isCovering ? <PendingLayer ref={layer} label={t('app.loading')} /> : null}
      <FailedWindow
        title={title}
        phase={phase}
        retryRef={retry}
        onRetry={handleRetry}
        onDismiss={handleDismiss}
      />
    </>
  );
}

/** Reads the code and shows the answer; returns how to stop waiting for it. */
function readWindowCode<Module>(read: WindowCodeRead<Module>): () => void {
  const { load, phase } = read;
  // closed or gone: the answer does nothing, the code is still remembered
  let isGone = false;
  const answer = (next: LazyWindowAnswer) => {
    if (!isGone) {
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
    isGone = true;
  };
}

/** Shows the answer, unless another window is open by now: then the opening is cancelled. */
function showAnswer<Module>(
  { setPhase, layer, retry, close }: WindowCodeRead<Module>,
  next: LazyWindowAnswer,
): void {
  if (!isOtherWindow(layer.current, retry.current)) {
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
    if (isOtherWindow(layer.current, null)) {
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
