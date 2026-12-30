import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Point } from '@/common/types/canvas/point';
import type { EditorStore } from '@/common/types/editor/store';
import { createEditorStore } from '@/editor';
import { initI18n } from '@/i18n';
import { sampleSchema } from '@/canvas/testing/fixtures';
import { mountSheet, stubSheetDom } from '@/canvas/testing/fixtures-dom';

beforeAll(() => {
  initI18n('en');
  stubSheetDom();
});

afterEach(cleanup);

const FIRST_BEND = { x: 192, y: 72 };
const SECOND_BEND = { x: 216, y: 72 };
const PEN = 7;
const FINGER = 8;
const MOUSE = 9;
/** The left button with the side button of the pen held. */
const LEFT_AND_SIDE = 3;

/** The sample sheet with two bends on its edge, which is selected. */
function mountSelected(): EditorStore {
  const schema = sampleSchema();

  schema.layout.edges['e_1'] = { waypoints: [{ ...FIRST_BEND }, { ...SECOND_BEND }] };
  const store = mountSheet(createEditorStore(schema));

  act(() => store.getState().select({ nodes: [], edges: ['e_1'] }));

  return store;
}

/** Where a point of the sheet is on the screen, whatever the view has been fitted to. */
function client(point: Point) {
  const viewport = document.querySelector('[data-canvas-viewport]');
  const [x = 0, y = 0, zoom = 1] = (viewport?.getAttribute('data-canvas-viewport') ?? '')
    .split(',')
    .map(Number);

  return { clientX: point.x * zoom + x, clientY: point.y * zoom + y };
}

function handleAt(index: number): Element {
  const handle = screen.getAllByTestId('canvas-waypoint')[index];

  if (handle === undefined) {
    throw new Error(`no handle ${index}`);
  }

  return handle;
}

describe('Canvas bend handles: a drag started while the one before still holds the sheet', () => {
  it('is not ended by a press that only the earlier drag listened for', () => {
    const store = mountSelected();
    const pane = document.querySelector('.react-flow__pane') as HTMLElement;
    const pen = { pointerId: PEN, pointerType: 'pen', buttons: LEFT_AND_SIDE };
    const finger = { pointerId: FINGER, pointerType: 'touch', buttons: 1 };

    fireEvent.pointerDown(handleAt(0), { ...pen, button: 0, ...client(FIRST_BEND) });
    fireEvent.pointerMove(handleAt(0), { ...pen, ...client({ x: 120, y: 120 }) });
    fireEvent.pointerDown(handleAt(1), { ...finger, button: 0, ...client(SECOND_BEND) });
    fireEvent.pointerMove(handleAt(1), { ...finger, ...client({ x: 300, y: 240 }) });
    // A mouse press on the sheet does not end the drag of a finger
    fireEvent.pointerDown(pane, { pointerId: MOUSE, pointerType: 'mouse', button: 0, buttons: 1 });
    fireEvent.pointerMove(handleAt(1), { ...finger, ...client({ x: 360, y: 240 }) });
    expect(store.getState().schema.layout.edges['e_1']?.waypoints?.[1]).toEqual({ x: 360, y: 240 });
  });
});

describe('Canvas bend handles: a second drag after one that is over', () => {
  it('follows the pointer that went past its handle to the sheet', () => {
    const store = mountSelected();
    const pane = document.querySelector('.react-flow__pane') as HTMLElement;
    const mouse = { pointerId: MOUSE, pointerType: 'mouse', buttons: 1 };

    fireEvent.pointerDown(handleAt(0), { ...mouse, button: 0, ...client(FIRST_BEND) });
    fireEvent.pointerMove(handleAt(0), { ...mouse, ...client({ x: 120, y: 120 }) });
    fireEvent.pointerUp(handleAt(0), { ...mouse, button: 0, buttons: 0 });
    fireEvent.pointerDown(handleAt(1), { ...mouse, button: 0, ...client(SECOND_BEND) });

    fireEvent.pointerMove(pane, { ...mouse, ...client({ x: 360, y: 240 }) });

    expect(store.getState().schema.layout.edges['e_1']?.waypoints?.[1]).toEqual({ x: 360, y: 240 });
  });
});

describe('Canvas bend handles: a click on a handle', () => {
  it('does not reach the edge under it, so the multi-select key does not unselect the edge', () => {
    const store = mountSelected();

    // Both, as the key of the platform is one of them
    fireEvent.keyDown(document, { key: 'Meta', code: 'MetaLeft' });
    fireEvent.keyDown(document, { key: 'Control', code: 'ControlLeft' });
    fireEvent.click(handleAt(0));
    expect(store.getState().selection.edges).toEqual(['e_1']);
    // The control: with the key held the same click on the edge itself takes it off
    fireEvent.click(screen.getByTestId('canvas-edge'));
    expect(store.getState().selection.edges).toEqual([]);
  });
});
