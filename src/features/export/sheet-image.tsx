import { useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { Canvas } from '../../canvas';
import { layoutPosition } from '../../canvas/flow-nodes';
import { NODE_HEIGHT, NODE_WIDTH, NOTE_HEIGHT } from '../../canvas/metrics';
import { getNodeType, isNodeTypeKey } from '../../model/registry';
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
const SETTLE_TIMEOUT_MS = 3000;
const POLL_MS = 16;
const STABLE_POLLS = 4;

interface PaneSize {
  width: number;
  height: number;
}

/** The part of the sheet above the stamp: big enough for every node at 100% with the margin around. */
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
    const isNote = isNodeTypeKey(node.type) && !getNodeType(node.type).semantic;
    maxY = Math.max(maxY, y + (isNote ? NOTE_HEIGHT : NODE_HEIGHT));
  }
  const hasNodes = schema.nodes.length > 0;
  const width = hasNodes ? (maxX - minX) * FIT_ROOM + 2 * MARGIN : 0;
  const height = hasNodes ? (maxY - minY) * FIT_ROOM + 2 * MARGIN : 0;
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
        className="relative bg-canvas text-body text-text [&_.react-flow__handle]:hidden"
        style={{ width: size.width }}
      >
        <div className="relative" style={{ width: size.width, height: size.height }}>
          <div className="absolute inset-0">
            <Canvas />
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
async function settle(sheet: HTMLElement, job: SheetJob): Promise<void> {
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
    const viewport = sheet.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform;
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
