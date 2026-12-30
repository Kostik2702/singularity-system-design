import { act, cleanup, render } from '@testing-library/react';
import { useContext, type ReactNode, type Context } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WaypointCommandSender } from '@/common/types/canvas/sheet-context';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import {
  HandlesContext,
  LabelLayerContext,
  SheetContextProvider,
  WaypointCommandContext,
} from './sheet-context';

afterEach(cleanup);

const seen = { handles: [] as boolean[], sender: [] as unknown[], layer: [] as number[] };

interface ProbeProps<Value> {
  context: Context<Value>;
  record: (value: Value) => void;
}

function Probe<Value>({ context, record }: ProbeProps<Value>) {
  record(useContext(context));

  return null;
}

function recordHandles(hasHandles: boolean) {
  seen.handles.push(hasHandles);
}

function recordSender(value: unknown) {
  seen.sender.push(value);
}

function recordLayer(value: number) {
  seen.layer.push(value);
}

// one element, kept across renders, so that only a context can draw a probe again
const probes: ReactNode = (
  <>
    <Probe context={HandlesContext} record={recordHandles} />
    <Probe context={WaypointCommandContext} record={recordSender} />
    <Probe context={LabelLayerContext} record={recordLayer} />
  </>
);

function reset() {
  seen.handles = [];
  seen.sender = [];
  seen.layer = [];
}

function provider({
  hasHandles,
  send,
  layer,
}: {
  hasHandles: boolean;
  send: WaypointCommandSender;
  layer: number;
}) {
  return (
    <SheetContextProvider shouldShowHandles={hasHandles} sendWaypoints={send} labelLayer={layer}>
      {probes}
    </SheetContextProvider>
  );
}

describe('SheetContextProvider', () => {
  it('has the defaults outside of a sheet', () => {
    reset();
    render(probes);
    expect(seen).toEqual({ handles: [true], sender: [null], layer: [0] });
  });

  it('hands out the three values it was given, each to its own context', () => {
    reset();
    const send = vi.fn();

    render(provider({ hasHandles: false, send, layer: 2000 }));
    expect(seen.handles).toEqual([false]);
    expect(seen.sender).toEqual([send]);
    expect(seen.layer).toEqual([2000]);
    const command = { type: 'noop' } as unknown as EditorCommand;

    (seen.sender[0] as WaypointCommandSender)(command, { gesture: 'g' });
    expect(send).toHaveBeenCalledWith(command, { gesture: 'g' });
  });

  it('draws again only the readers of the context that changed', () => {
    const send = vi.fn();
    const view = render(provider({ hasHandles: true, send, layer: 0 }));

    reset();

    act(() => view.rerender(provider({ hasHandles: true, send, layer: 1000 })));
    expect(seen).toEqual({ handles: [], sender: [], layer: [1000] });

    reset();
    act(() => view.rerender(provider({ hasHandles: false, send, layer: 1000 })));
    expect(seen).toEqual({ handles: [false], sender: [], layer: [] });

    reset();
    const other = vi.fn();

    act(() => view.rerender(provider({ hasHandles: false, send: other, layer: 1000 })));
    expect(seen).toEqual({ handles: [], sender: [other], layer: [] });

    reset();
    act(() => view.rerender(provider({ hasHandles: false, send: other, layer: 1000 })));
    expect(seen).toEqual({ handles: [], sender: [], layer: [] });
  });
});
