import { act, fireEvent, screen } from '@testing-library/react';
import type { EditorStore } from '@/common/types/editor/store';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { createEditorStore } from '@/editor';
import { sampleSchema } from '@/canvas/testing/fixtures';
import { mountSheet, toClientPoint } from '@/canvas/testing/fixtures-dom';

export const BENDS = [
  { x: 192, y: 72 },
  { x: 216, y: 72 },
];

/** `e_1` with two bends, so that it has handles to show. */
export function bentSchema(): SchemaFile {
  const schema = sampleSchema();

  schema.layout.edges['e_1'] = { waypoints: BENDS.map((bend) => ({ ...bend })) };

  return schema;
}

export function mount(
  schema: SchemaFile = bentSchema(),
  props: { shouldShowHandles?: boolean; onCommandRejected?: (error: unknown) => void } = {},
): EditorStore {
  return mountSheet(createEditorStore(schema), props);
}

export function select(store: EditorStore, edges: string[]) {
  act(() => store.getState().select({ nodes: [], edges }));
}

export function bends(store: EditorStore) {
  return store.getState().schema.layout.edges['e_1']?.waypoints;
}

export function handleElements() {
  return screen.queryAllByTestId('canvas-waypoint');
}

export function handleAt(index: number) {
  return handleElements()[index] as unknown as SVGGElement;
}

export function edgeElement() {
  return screen.getByTestId('canvas-edge');
}

export function linePath() {
  return edgeElement().querySelector('path.react-flow__edge-path') as SVGPathElement;
}

export function dragTo(element: Element, ...points: { x: number; y: number }[]) {
  fireEvent.pointerDown(element, {
    pointerId: 1,
    button: 0,
    buttons: 1,
    ...toClientPoint(BENDS[0]!),
  });

  for (const point of points) {
    fireEvent.pointerMove(element, { pointerId: 1, buttons: 1, ...toClientPoint(point) });
  }

  fireEvent.pointerUp(element, { pointerId: 1 });
}

/** A drag that is not finished: the button goes down and the pointer moves, but no pointerup comes. */
export function dragWithoutEnd(element: Element, ...points: { x: number; y: number }[]) {
  fireEvent.pointerDown(element, {
    pointerId: 1,
    button: 0,
    buttons: 1,
    ...toClientPoint(BENDS[0]!),
  });

  for (const point of points) {
    fireEvent.pointerMove(element, { pointerId: 1, buttons: 1, ...toClientPoint(point) });
  }
}
