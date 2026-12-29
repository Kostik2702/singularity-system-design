import { useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { Canvas, sheetBounds, type Viewport } from '../../canvas';
import { createEditorStore, EditorProvider } from '../../editor';
import { exportElementToPng, exportElementToSvg } from '../../export/image';
import { i18n, I18nextProvider } from '../../i18n';
import { STAMP_INSET, STAMP_WIDTH, TitleBlock } from '../sheet-stamp';
import type { SheetJob, SheetRenderer } from './export-files';

// Space around the nodes, in px of the picture (multiples of the 4 px design step).
const MARGIN = 48;
// The sheet is fitted to the nodes with this much room around them, so the fit never zooms out.
const FIT_ROOM = 1.25;
const MIN_PANE_HEIGHT = 192;
// The picture is drawn at a density of 2 and no side of it is over 16384 px (the library's canvas): a
// sheet with a side over this is scaled down, so it is framed by what is drawn on it, without the room.
const DENSE_ABOVE = 8192;
// The longest side of a sheet that is still drawn at 1 px of the picture per px of the sheet.
const MAX_SIDE = 16384;
// Half the width of a selected line, the widest there is.
const EDGE_HALF = 2;

export const SETTLE_TIMEOUT_MS = 3000;

interface PaneSize {
  width: number;
  height: number;
}

/**
 * The part of the sheet above the stamp: big enough for every node at 100% with the margin around.
 * The canvas says what the nodes and the bends of the edges need (`sheetBounds`); the room for the fit
 * and the margin are the picture's.
 */
export function paneSize({ schema }: SheetJob): PaneSize {
  const bounds = sheetBounds(schema);
  const hasNodes = schema.nodes.length > 0;
  const width = hasNodes ? bounds.width * FIT_ROOM + 2 * MARGIN : 0;
  const height = hasNodes ? bounds.height * FIT_ROOM + 2 * MARGIN : 0;

  return {
    width: Math.ceil(Math.max(width, STAMP_WIDTH + 2 * STAMP_INSET)),
    height: Math.ceil(Math.max(height, MIN_PANE_HEIGHT)),
  };
}

/** A rectangle of the sheet, in px of the sheet at 100%. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface Frame extends PaneSize {
  viewport: Viewport;
}

/**
 * The tight frame of a sheet: what is drawn on it (`content`) at 100%, centred, with the margin round
 * it. The margin gives way, down to none, before the picture would be drawn smaller than 1:1; content
 * longer than that is not cut. The stamp's row lies below the pane and counts into its height.
 */
export function denseFrame(content: Box, stampRow: number): Frame {
  const left = Math.floor(content.left);
  const top = Math.floor(content.top);
  const contentWidth = Math.ceil(content.right) - left;
  const contentHeight = Math.ceil(content.bottom) - top;
  const margin = (size: number, side: number) =>
    Math.max(0, Math.min(MARGIN, Math.floor((side - size) / 2)));
  const width = Math.max(
    contentWidth + 2 * margin(contentWidth, MAX_SIDE),
    STAMP_WIDTH + 2 * STAMP_INSET,
  );
  const height = Math.max(
    contentHeight + 2 * margin(contentHeight, MAX_SIDE - stampRow),
    MIN_PANE_HEIGHT,
  );

  return {
    width,
    height,
    viewport: {
      x: Math.floor((width - contentWidth) / 2) - left,
      y: Math.floor((height - contentHeight) / 2) - top,
      zoom: 1,
    },
  };
}

/** The box of the nodes, lines and names of a drawn sheet, in px of the sheet; null when nothing is drawn. */
function drawnBox(sheet: HTMLElement): Box | null {
  const pane = sheet.querySelector('.react-flow');
  const mark = sheet.querySelector('[data-canvas-viewport]');

  if (pane === null || mark === null) {
    return null;
  }

  const [x = 0, y = 0, zoom = 1] = (mark.getAttribute('data-canvas-viewport') ?? '')
    .split(',')
    .map(Number);
  const origin = pane.getBoundingClientRect();
  const box: Box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  const drawn = sheet.querySelectorAll(
    '.react-flow__node, .react-flow__edge path, [data-testid=canvas-edge-label]',
  );

  for (const element of drawn) {
    const rect = element.getBoundingClientRect();
    // the box of a path is that of its middle line
    const half = element.tagName === 'path' ? EDGE_HALF : 0;

    box.left = Math.min(box.left, (rect.left - origin.left - x) / zoom - half);
    box.top = Math.min(box.top, (rect.top - origin.top - y) / zoom - half);
    box.right = Math.max(box.right, (rect.right - origin.left - x) / zoom + half);
    box.bottom = Math.max(box.bottom, (rect.bottom - origin.top - y) / zoom + half);
  }

  return drawn.length === 0 ? null : box;
}

/** The sheet as the editor draws it, without anything the user works with: no selection, no controls. */
function ExportSheet({
  job,
  frame,
  onSettled,
}: {
  job: SheetJob;
  /** A tight frame with its view; without it the pane is `paneSize` and the view is fitted to the nodes. */
  frame?: Frame;
  onSettled: () => void;
}) {
  const [store] = useState(() => createEditorStore(job.schema));
  const size = frame ?? paneSize(job);

  return (
    <EditorProvider store={store}>
      {/* The picture is read where there are no forced colours: the system must not repaint it. */}
      <div
        data-testid="export-sheet"
        className="relative bg-canvas text-body text-text forced-color-adjust-none"
        style={{ width: size.width }}
      >
        <div className="relative" style={{ width: size.width, height: size.height }}>
          <div className="absolute inset-0">
            <Canvas handles={false} onSettled={onSettled} initialViewport={frame?.viewport} />
          </div>
        </div>
        {/* The stamp lies below the nodes, so it never covers one; the row is as high as the stamp needs. */}
        <div
          data-testid="export-sheet-stamp"
          className="relative"
          style={{ height: 'calc(var(--spacing) * 28)' }}
        >
          <TitleBlock {...job.stamp} schemaName={job.schema.name} />
        </div>
      </div>
    </EditorProvider>
  );
}

/**
 * Resolves when the sheet has said it is settled, or at the timeout: a sheet that never says so is
 * drawn as it is.
 */
export async function settle(settled: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, SETTLE_TIMEOUT_MS);
  });

  try {
    await Promise.race([settled, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Draws the sheet off screen, hands its element to `take`, and removes everything again. */
async function drawn<T>(
  job: SheetJob,
  frame: Frame | undefined,
  take: (sheet: HTMLElement, stampRow: number) => Promise<T>,
): Promise<T> {
  const host = document.createElement('div');

  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;left:-100000px;top:0;pointer-events:none;';

  // Else the styles of an SVG carry the `-webkit-locale` of the window.
  if (job.language !== undefined) {
    host.lang = job.language;
  }

  document.body.append(host);
  const root = createRoot(host);
  let onSettled = () => {};
  const settled = new Promise<void>((resolve) => {
    onSettled = resolve;
  });

  try {
    const element = <ExportSheet job={job} frame={frame} onSettled={onSettled} />;
    // A clone fixed on the language of the export: the stamp, its date and the spoken names stay in it.
    const content =
      job.language === undefined ? (
        element
      ) : (
        <I18nextProvider i18n={i18n.cloneInstance({ lng: job.language })}>
          {element}
        </I18nextProvider>
      );

    flushSync(() => root.render(content));
    const sheet = host.querySelector<HTMLElement>('[data-testid=export-sheet]');

    if (sheet === null) {
      throw new Error('The export sheet was not drawn');
    }

    const stampRow = sheet.querySelector<HTMLElement>('[data-testid=export-sheet-stamp]');
    const stamp = sheet.querySelector<HTMLElement>('[data-testid=title-block]');

    if (stampRow !== null && stamp !== null) {
      stampRow.style.height = `${stamp.offsetHeight + 2 * STAMP_INSET}px`;
    }

    await settle(settled);

    return await take(sheet, stampRow?.offsetHeight ?? 0);
  } finally {
    root.unmount();
    host.remove();
  }
}

/**
 * Hands the sheet of the picture to `capture`. A sheet with a side over `DENSE_ABOVE` is drawn twice:
 * first as any other, to measure what is on it, then in the tight frame round that.
 */
async function withSheet<T>(
  job: SheetJob,
  capture: (sheet: HTMLElement) => Promise<T>,
): Promise<T> {
  const first = await drawn(job, undefined, async (sheet, stampRow) => {
    const { width, height } = paneSize(job);
    const long = width > DENSE_ABOVE || height + stampRow > DENSE_ABOVE;
    const content = long ? drawnBox(sheet) : null;

    if (content === null) {
      return { picture: await capture(sheet) };
    }

    return { frame: denseFrame(content, stampRow) };
  });

  return 'frame' in first ? drawn(job, first.frame, capture) : first.picture;
}

/** The renderer the dialog uses in the app: html-to-image over a sheet drawn off screen. */
export const domSheetRenderer: SheetRenderer = {
  png: (job) => withSheet(job, exportElementToPng),
  svg: (job) => withSheet(job, exportElementToSvg),
};
