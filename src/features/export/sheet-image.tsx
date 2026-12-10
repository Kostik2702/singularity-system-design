import { useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { Canvas, sheetBounds } from '../../canvas';
import { createEditorStore, EditorProvider } from '../../editor';
import { exportElementToPng, exportElementToSvg } from '../../export/image';
import { STAMP_INSET, STAMP_WIDTH, TitleBlock } from '../sheet-stamp';
import type { SheetJob, SheetRenderer } from './export-files';

// Space around the nodes, in px of the picture (multiples of the 4 px design step).
const MARGIN = 48;
// The sheet is fitted to the nodes with this much room around them, so the fit never zooms out.
const FIT_ROOM = 1.25;
const MIN_PANE_HEIGHT = 192;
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

/** The sheet as the editor draws it, without anything the user works with: no selection, no controls. */
function ExportSheet({ job, onSettled }: { job: SheetJob; onSettled: () => void }) {
  const [store] = useState(() => createEditorStore(job.schema));
  const size = paneSize(job);
  return (
    <EditorProvider store={store}>
      <div
        data-testid="export-sheet"
        className="relative bg-canvas text-body text-text"
        style={{ width: size.width }}
      >
        <div className="relative" style={{ width: size.width, height: size.height }}>
          <div className="absolute inset-0">
            <Canvas handles={false} onSettled={onSettled} />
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

/** Draws the sheet off screen, hands its element to `capture`, and removes everything again. */
async function withSheet<T>(
  job: SheetJob,
  capture: (sheet: HTMLElement) => Promise<T>,
): Promise<T> {
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;left:-100000px;top:0;pointer-events:none;';
  document.body.append(host);
  const root = createRoot(host);
  let onSettled = () => {};
  const settled = new Promise<void>((resolve) => {
    onSettled = resolve;
  });
  try {
    flushSync(() => root.render(<ExportSheet job={job} onSettled={onSettled} />));
    const sheet = host.querySelector<HTMLElement>('[data-testid=export-sheet]');
    if (sheet === null) throw new Error('The export sheet was not drawn');
    const stampRow = sheet.querySelector<HTMLElement>('[data-testid=export-sheet-stamp]');
    const stamp = sheet.querySelector<HTMLElement>('[data-testid=title-block]');
    if (stampRow !== null && stamp !== null) {
      stampRow.style.height = `${stamp.offsetHeight + 2 * STAMP_INSET}px`;
    }
    await settle(settled);
    return await capture(sheet);
  } finally {
    root.unmount();
    host.remove();
  }
}

/** The renderer the dialog uses in the app: html-to-image over a sheet drawn off screen. */
export const domSheetRenderer: SheetRenderer = {
  png: (job) => withSheet(job, exportElementToPng),
  svg: (job) => withSheet(job, exportElementToSvg),
};
