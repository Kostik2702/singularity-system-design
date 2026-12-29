import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from '../../i18n';
import { Button } from '../../ui/components/button';
import { Dialog } from '../../ui/components/dialog';

/** The code that came: a later opening, on any screen, neither reads nor waits. */
const loaded = new WeakMap<() => Promise<unknown>, unknown>();

/** A held Enter or space does not press a button of the window of the refusal (G-10). */
const ignoreRepeat = (event: KeyboardEvent) => {
  if (event.repeat && (event.key === 'Enter' || event.key === ' ')) {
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
export function LazyWindow<M>({
  open,
  onClose,
  title,
  load,
  children,
}: {
  open: boolean;
  onClose(): void;
  /** The title of the window: the window of the refusal carries it. */
  title: string;
  /** Reads the code. The same function on every render: what came is remembered by it. */
  load(): Promise<M>;
  children(code: M): ReactNode;
}) {
  const { t } = useTranslation();
  // `swap`: the window of the refusal gives the focus back before the window that came takes it.
  const [phase, setPhase] = useState<'idle' | 'failed' | 'retrying' | 'swap' | 'ready'>('idle');

  if (!open && phase !== 'idle') {
    setPhase('idle');
  }

  const code = loaded.get(load) as M | undefined;
  const loading = open && code === undefined && (phase === 'idle' || phase === 'retrying');
  const covering = loading && phase === 'idle';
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
    const answer = (next: 'failed' | 'swap' | 'ready') => {
      if (gone) {
        return;
      }

      if (!otherWindow(layer.current, retry.current)) {
        return setPhase(next);
      }

      // a code that came is drawn closed
      setPhase(next === 'failed' ? 'idle' : 'ready');
      close.current();
    };

    load().then(
      (module) => {
        loaded.set(load, module);
        answer(phase === 'retrying' ? 'swap' : 'ready');
      },
      () => answer('failed'),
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

      if (event.key === 'Escape') {
        close.current();
      } else if (!['Tab', 'Enter', ' '].includes(event.key)) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
    };

    window.addEventListener('keydown', onKey, true);

    return () => window.removeEventListener('keydown', onKey, true);
  }, [covering]);

  useEffect(() => {
    if (phase === 'failed') {
      // after the window of the refusal took the focus itself, and remembered where it was
      const timer = setTimeout(() => retry.current?.focus(), 0);

      return () => clearTimeout(timer);
    }

    if (phase === 'swap') {
      // two ticks: the window of the refusal gives the focus back after the first one
      let timer = setTimeout(() => {
        timer = setTimeout(() => setPhase('ready'), 0);
      }, 0);

      return () => clearTimeout(timer);
    }
  }, [phase]);

  if (code !== undefined && phase !== 'swap') {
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
        open={phase === 'failed' || phase === 'retrying'}
        onOpenChange={(next) => {
          if (next) {
            return;
          }

          setPhase('idle');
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
                setPhase('idle');
                onClose();
              }}
            >
              {t('common.close')}
            </Button>
            <Button
              ref={retry}
              variant="primary"
              aria-disabled={phase === 'retrying'}
              onKeyDown={ignoreRepeat}
              onClick={() => setPhase('retrying')}
            >
              {t('app.error.retry')}
            </Button>
          </>
        }
      />
    </>
  );
}
