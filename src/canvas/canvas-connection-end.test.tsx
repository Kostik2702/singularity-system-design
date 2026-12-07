import { act, cleanup, render } from '@testing-library/react';
import type { ReactFlowProps } from '@xyflow/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditorStore, EditorProvider, type EditorStore } from '../editor';
import { initI18n } from '../i18n';
import type { SchemaFile } from '../model';
import { Canvas } from './canvas';
import { sampleSchema } from './fixtures';

// The end of a connection drag finds the node by the point where the pointer was let go. jsdom
// cannot make React Flow raise a connection, so ReactFlow is a stub that keeps its props (as in
// canvas-fresh-schema.test.tsx) and `elementsFromPoint`, which jsdom lacks, is a stub too: it
// answers what the browser would list at the point.
const flow = vi.hoisted(() => ({ props: null as unknown }));

vi.mock('@xyflow/react', async (importOriginal) => {
  const original = await importOriginal<typeof import('@xyflow/react')>();
  return {
    ...original,
    ReactFlow: (props: unknown) => {
      flow.props = props;
      return null;
    },
  };
});

type EndState = Parameters<NonNullable<ReactFlowProps['onConnectEnd']>>[1];

beforeAll(() => {
  initI18n('en');
});

let listed: Element[] = [];

beforeEach(() => {
  listed = [];
  Object.defineProperty(document, 'elementsFromPoint', {
    configurable: true,
    value: vi.fn(() => listed),
  });
});

afterEach(() => {
  cleanup();
  flow.props = null;
  document.body.replaceChildren();
  Reflect.deleteProperty(document, 'elementsFromPoint');
});

function mountSheet(): EditorStore {
  const store = createEditorStore(sampleSchema());
  render(
    <EditorProvider store={store}>
      <Canvas />
    </EditorProvider>,
  );
  return store;
}

/** An element inside the body of the node, the way the browser lists what lies at a point. */
function inNode(id: string): Element {
  const body = document.createElement('div');
  body.dataset.nodeId = id;
  const inner = document.createElement('span');
  body.append(inner);
  document.body.append(body);
  return inner;
}

function elsewhere(testId: string): Element {
  const el = document.createElement('div');
  el.dataset.testid = testId;
  document.body.append(el);
  return el;
}

function withTarget<E extends Event>(event: E, target: Element): E {
  Object.defineProperty(event, 'target', { value: target });
  return event;
}

function mouseEnd(target: Element, x = 300, y = 20): MouseEvent {
  return withTarget(new MouseEvent('mouseup', { clientX: x, clientY: y }), target);
}

/** What a finger lifts: the target is where the touch began, the point is in `changedTouches`. */
function touchEnd(target: Element, x = 300, y = 20): TouchEvent {
  const event = new Event('touchend');
  Object.defineProperties(event, {
    changedTouches: { value: [{ clientX: x, clientY: y }] },
    touches: { value: [] },
  });
  return withTarget(event, target) as unknown as TouchEvent;
}

function endDrag(event: MouseEvent | TouchEvent, from: string | null, onHandle = false) {
  const onConnectEnd = (flow.props as ReactFlowProps).onConnectEnd;
  const state = {
    fromNode: from === null ? null : { id: from },
    toHandle: onHandle ? { id: 'left' } : null,
  } as unknown as EndState;
  act(() => onConnectEnd?.(event, state));
}

const newEdges = (store: EditorStore) => store.getState().schema.edges.slice(1);

describe('Canvas end of a connection drag finds the node by the point of the release', () => {
  it('joins the nodes for a touch that began on the source and ended over another node', () => {
    const store = mountSheet();
    listed = [inNode('n_ext')];
    endDrag(touchEnd(inNode('n_ui')), 'n_ui');
    expect(newEdges(store)).toHaveLength(1);
    expect(newEdges(store)[0]).toMatchObject({
      type: 'generic',
      from: { node: 'n_ui' },
      to: { node: 'n_ext' },
    });
  });

  it('joins the nodes when the name of another edge lies on the node at the point', () => {
    const store = mountSheet();
    const label = elsewhere('canvas-edge-label');
    listed = [label, inNode('n_ext')];
    endDrag(mouseEnd(label), 'n_ui');
    expect(newEdges(store)).toHaveLength(1);
    expect(newEdges(store)[0]).toMatchObject({ from: { node: 'n_ui' }, to: { node: 'n_ext' } });
  });

  it('does the same for a mouse and for a touch', () => {
    const viaMouse = mountSheet();
    listed = [inNode('n_ext')];
    endDrag(mouseEnd(inNode('n_ui')), 'n_ui');
    cleanup();
    const viaTouch = mountSheet();
    endDrag(touchEnd(inNode('n_ui')), 'n_ui');
    const strip = (edges: SchemaFile['edges']) =>
      edges.map(({ type, from, to }) => ({ type, from, to }));
    expect(strip(newEdges(viaTouch))).toEqual(strip(newEdges(viaMouse)));
    expect(newEdges(viaMouse)).toHaveLength(1);
  });

  it('asks for the elements at the point of the release', () => {
    mountSheet();
    endDrag(touchEnd(inNode('n_ui'), 111, 222), 'n_ui');
    expect(document.elementsFromPoint).toHaveBeenCalledWith(111, 222);
  });

  it('takes the node that lies highest where two overlap', () => {
    const store = mountSheet();
    listed = [inNode('n_odd'), inNode('n_ext')];
    endDrag(mouseEnd(inNode('n_ui')), 'n_ui');
    expect(newEdges(store)).toHaveLength(1);
    expect(newEdges(store)[0]).toMatchObject({ to: { node: 'n_odd' } });
  });

  it('sends nothing over the empty sheet, even when the target of the event is inside a node', () => {
    const store = mountSheet();
    listed = [elsewhere('canvas')];
    endDrag(mouseEnd(inNode('n_ext')), 'n_ui');
    expect(newEdges(store)).toHaveLength(0);
  });

  it('sends nothing over the body of the node the drag began at', () => {
    const store = mountSheet();
    listed = [inNode('n_ui')];
    endDrag(touchEnd(inNode('n_ext')), 'n_ui');
    expect(newEdges(store)).toHaveLength(0);
  });

  it('sends nothing over a note', () => {
    const store = mountSheet();
    listed = [inNode('n_note')];
    endDrag(mouseEnd(inNode('n_ext')), 'n_ui');
    expect(newEdges(store)).toHaveLength(0);
  });

  it('leaves a release on a connection point to onConnect: no second edge', () => {
    const store = mountSheet();
    listed = [inNode('n_ext')];
    endDrag(mouseEnd(inNode('n_ext')), 'n_ui', true);
    expect(newEdges(store)).toHaveLength(0);
  });
});
