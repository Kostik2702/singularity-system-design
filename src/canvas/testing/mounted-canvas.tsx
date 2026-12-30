import { createEvent, fireEvent, screen } from '@testing-library/react';
import { type ComponentProps } from 'react';
import type { EditorStore } from '@/common/types/editor/store';
import { createEditorStore } from '@/editor';
import { Canvas } from '@/canvas/canvas';
import { NODE_TYPE_MIME } from '@/canvas/node/palette-drop';
import { initI18n } from '@/i18n';
import { sampleSchema } from './fixtures';
import { mountSheet, stubSheetDom } from './fixtures-dom';

export function mount(
  store: EditorStore = createEditorStore(sampleSchema()),
  props: ComponentProps<typeof Canvas> = {},
) {
  return mountSheet(store, props, <input aria-label="outside" />);
}

export function mountWith(props: ComponentProps<typeof Canvas>) {
  return mount(createEditorStore(sampleSchema()), props);
}

export function edgeElement(id: string) {
  return screen
    .getAllByTestId('canvas-edge')
    .find((element) => element.getAttribute('data-edge-id') === id) as HTMLElement;
}

/** The name of an edge: it is in the layer of names, not inside the element of the edge. */
export function labelElement(id: string) {
  return screen
    .getAllByTestId('canvas-edge-label')
    .find((element) => element.getAttribute('data-edge-id') === id) as HTMLElement;
}

export function nodeElement(id: string) {
  return screen
    .getAllByTestId('canvas-node')
    .find((element) => element.getAttribute('data-node-id') === id) as HTMLElement;
}

/** `jsdom` has no `DragEvent`, so the pointer coordinates are put on the event by hand. */
export function drop(
  target: HTMLElement,
  value: string,
  { x: clientX, y: clientY } = { x: 10, y: 10 },
) {
  const event = createEvent.drop(target, { dataTransfer: dropData(value) });

  Object.defineProperties(event, { clientX: { value: clientX }, clientY: { value: clientY } });
  fireEvent(target, event);
}

export function dropData(value: string) {
  return {
    getData: (type: string) => (type === NODE_TYPE_MIME ? value : ''),
    types: [NODE_TYPE_MIME],
  };
}

/** The sheet in `jsdom`: the English strings and the sizes of its elements. */
export function prepareSheet() {
  initI18n('en');
  stubSheetDom();
}
