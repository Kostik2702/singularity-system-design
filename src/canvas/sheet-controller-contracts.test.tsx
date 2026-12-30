import { act, cleanup } from '@testing-library/react';
import type { ReactFlowProps } from '@xyflow/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEditorStore } from '@/editor';
import type { DispatchOptions, EditorCommand } from '@/common/types/editor/editor-command';
import { initI18n } from '@/i18n';
import { sampleSchema } from './testing/fixtures';
import { mountSheet } from './testing/fixtures-dom';

const flow = vi.hoisted(() => ({ props: null as unknown }));

vi.mock('@xyflow/react', async (importOriginal) => {
  const { withCapturedReactFlow } = await import('./testing/fixtures-dom');

  return withCapturedReactFlow(await importOriginal<typeof import('@xyflow/react')>(), flow);
});

function props() {
  return flow.props as ReactFlowProps;
}

type NodesChange = NonNullable<ReactFlowProps['onNodesChange']>;

function changeset(changes: unknown[]) {
  return { toArray: () => changes } as unknown as Parameters<NodesChange>[0];
}

const HANDLERS = [
  'onNodesChange',
  'onEdgesChange',
  'onConnect',
  'onConnectEnd',
  'isValidConnection',
  'onBeforeDelete',
  'onDragOver',
  'onDrop',
] as const;

beforeAll(() => {
  initI18n('en');
});

afterEach(() => {
  cleanup();
  flow.props = null;
});

function mountSpied() {
  const store = createEditorStore(sampleSchema());
  const sent: { command: EditorCommand; options?: DispatchOptions }[] = [];
  const original = store.getState().dispatch;

  store.setState({
    dispatch: (command: EditorCommand, options?: DispatchOptions) => {
      sent.push({ command, options });

      return original(command, options);
    },
  });

  mountSheet(store);

  return { store, sent };
}

describe('sheet controller: handler identity', () => {
  it('every handler given to React Flow keeps its identity across a schema edit and a selection change', () => {
    const { store } = mountSpied();
    const before = Object.fromEntries(HANDLERS.map((handler) => [handler, props()[handler]]));

    for (const handler of HANDLERS) {
      expect(typeof before[handler], handler).toBe('function');
    }

    act(() => {
      store.getState().dispatch({ type: 'moveNodes', moves: [{ id: 'n_ui', x: 48, y: 48 }] });
    });

    act(() => store.getState().select({ nodes: ['n_ext'], edges: [] }));
    // Control: the nodes array is new after the edit (the props were captured again)
    expect(store.getState().schema.layout.nodes['n_ui']).toEqual({ x: 48, y: 48 });

    for (const handler of HANDLERS) {
      expect(props()[handler], handler).toBe(before[handler]);
    }
  });
});

describe('sheet controller: drag state written synchronously', () => {
  it('a drag stream and its end in the same tick make a mouse move (no keyboard mark)', () => {
    const { sent } = mountSpied();

    act(() => {
      props().onNodesChange?.(
        changeset([{ type: 'position', id: 'n_ui', position: { x: 12, y: 12 }, dragging: true }]),
      );
      props().onNodesChange?.(
        changeset([{ type: 'position', id: 'n_ui', position: { x: 24, y: 24 }, dragging: false }]),
      );
    });

    const moves = sent.filter((seenState) => seenState.command.type === 'moveNodes');

    expect(moves).toHaveLength(1);
    expect(moves[0]!.options?.isFromKeyboard ?? false).toBe(false);
  });

  it('a settled batch with no stream before it is a key press (keyboard mark)', () => {
    const { sent } = mountSpied();

    act(() => {
      props().onNodesChange?.(
        changeset([{ type: 'position', id: 'n_ui', position: { x: 12, y: 0 }, dragging: false }]),
      );
    });

    const moves = sent.filter((seenState) => seenState.command.type === 'moveNodes');

    expect(moves).toHaveLength(1);
    expect(moves[0]!.options?.isFromKeyboard).toBe(true);
  });
});
