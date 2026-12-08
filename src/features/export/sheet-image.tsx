import { useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { Canvas, layoutPosition, NODE_WIDTH, nodeHeight } from '../../canvas';
import { createEditorStore, EditorProvider } from '../../editor';
import { exportElementToPng, exportElementToSvg } from '../../export/image';
import { TitleBlock } from '../editor/title-block';
import type { SheetJob, SheetRenderer } from './export-files';

// Space around the nodes, in px of the picture (multiples of the 4 px design step).
const MARGIN = 48;
// The sheet is fitted to the nodes with this much room around them, so the fit never zooms out.
const FIT_ROOM = 1.25;
// The stamp is 320 px wide (`w-80`) and sits 16 px from the sheet's edges.
const STAMP_WIDTH = 320;
const STAMP_INSET = 16;
const MIN_PANE_HEIGHT = 192;
export const SETTLE_TIMEOUT_MS = 3000;
const POLL_MS = 16;
const STABLE_POLLS = 4;

interface PaneSize {
  width: number;
  height: number;
}

/**
 * The part of the sheet above the stamp: big enough for every node at 100% with the margin around.
 *
 * The canvas fits the view to the nodes only and centres them, so a bend of an edge outside the nodes
 * is kept in the picture by growing the area evenly around the nodes' centre, up to the farthest bend on
 * each axis. A sheet whose bends all lie within the nodes' box gets the size the nodes alone give.
 */
export function paneSize({ schema }: SheetJob): PaneSize {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of schema.nodes) {
    const { x, y } = layoutPosition(schema, node.id);
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + NODE_WIDTH);
    maxY = Math.max(maxY, y + nodeHeight(node.type));
  }
  const hasNodes = schema.nodes.length > 0;
  let spanX = maxX - minX;
  let spanY = maxY - minY;
  if (hasNodes) {
    const centreX = (minX + maxX) / 2;
    const centreY = (minY + maxY) / 2;
    let reachX = 0;
    let reachY = 0;
    for (const edge of schema.edges) {
      // a loop has no bends on the sheet, and a layout entry without an edge is not drawn
      if (edge.from.node === edge.to.node) continue;
      if (!Object.hasOwn(schema.layout.edges, edge.id)) continue;
      for (const { x, y } of schema.layout.edges[edge.id]?.waypoints ?? []) {
        reachX = Math.max(reachX, Math.abs(x - centreX));
        reachY = Math.max(reachY, Math.abs(y - centreY));
      }
    }
    spanX = Math.max(spanX, 2 * reachX);
    spanY = Math.max(spanY, 2 * reachY);
  }
  const width = hasNodes ? spanX * FIT_ROOM + 2 * MARGIN : 0;
  const height = hasNodes ? spanY * FIT_ROOM + 2 * MARGIN : 0;
  return {
    width: Math.ceil(Math.max(width, STAMP_WIDTH + 2 * STAMP_INSET)),
    height: Math.ceil(Math.max(height, MIN_PANE_HEIGHT)),
  };
}

/** The sheet as the editor draws it, without anything the user works with: no selection, no controls. */
function ExportSheet({ job }: { job: SheetJob }) {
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
            <Canvas handles={false} />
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

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Waits until the nodes and edges are in the DOM and the fit to the sheet has stopped moving. */
export async function settle(sheet: HTMLElement, job: SheetJob): Promise<void> {
  const expected = job.schema.nodes.length + job.schema.edges.length;
  const deadline = Date.now() + SETTLE_TIMEOUT_MS;
  // An empty sheet has no fit to wait for.
  const stablePolls = job.schema.nodes.length === 0 ? 2 : STABLE_POLLS;
  let previous = '';
  let stable = 0;
  while (Date.now() < deadline) {
    await sleep(POLL_MS);
    const drawn =
      sheet.querySelectorAll('[data-testid=canvas-node]').length +
      sheet.querySelectorAll('[data-testid=canvas-edge]').length;
    const viewport = sheet
      .querySelector('[data-canvas-viewport]')
      ?.getAttribute('data-canvas-viewport');
    const state = `${drawn}|${viewport ?? ''}`;
    stable = state === previous ? stable + 1 : 0;
    previous = state;
    const placed = job.schema.nodes.length === 0 || (viewport ?? '') !== '';
    if (drawn >= expected && placed && stable >= stablePolls) return;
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
  try {
    flushSync(() => root.render(<ExportSheet job={job} />));
    const sheet = host.querySelector<HTMLElement>('[data-testid=export-sheet]');
    if (sheet === null) throw new Error('The export sheet was not drawn');
    const stampRow = sheet.querySelector<HTMLElement>('[data-testid=export-sheet-stamp]');
    const stamp = sheet.querySelector<HTMLElement>('[data-testid=title-block]');
    if (stampRow !== null && stamp !== null) {
      stampRow.style.height = `${stamp.offsetHeight + 2 * STAMP_INSET}px`;
    }
    await settle(sheet, job);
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
