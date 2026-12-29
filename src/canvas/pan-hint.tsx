import { useCallback, useEffect, useRef, useState } from 'react';
import type { ViewportMoveEvent } from '../common/types/canvas/pan-hint';
import { useTranslation } from '../i18n';

/** How long the hint stays over the sheet. */
export const PAN_HINT_MS = 4000;

/**
 * Whether the hint over the sheet shows. It comes once, right after the first pan with the mouse, and
 * never after a box selection (Shift+drag): whoever has found the box does not need to be told. The
 * state lives with the open sheet, nowhere else.
 */
export function usePanHint() {
  const [visible, setVisible] = useState(false);
  const spent = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  // React Flow calls this for every step of a pan and of a zoom; a drag with the mouse is `mousemove`
  const onMove = useCallback((event: ViewportMoveEvent) => {
    if (spent.current || event?.type !== 'mousemove') {
      return;
    }

    spent.current = true;
    setVisible(true);
    timer.current = setTimeout(() => setVisible(false), PAN_HINT_MS);
  }, []);

  const onBoxSelect = useCallback(() => {
    spent.current = true;
    clearTimeout(timer.current);
    setVisible(false);
  }, []);

  return { visible, onMove, onBoxSelect };
}

/** Over the top of the sheet, out of the way of the pointer. */
export function PanHint() {
  const { t } = useTranslation();

  return (
    <div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center px-3">
      <p
        role="status"
        data-testid="canvas-pan-hint"
        className="rounded-md border border-border bg-panel px-3 py-2 text-caption text-text"
      >
        {t('editor.canvas.panHint')}
      </p>
    </div>
  );
}
