import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorSelection } from '@/common/types/editor/editor-selection';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { initI18n } from '@/i18n';
import { markExactNumbers } from '@/model';
import { updateEdge, updateNode } from '@/model/ops';
import { Inspector } from './inspector';
import { inspectorView } from './inspector-view';
import { otherNodeProperties } from './other-properties';
import { nodeSelection, edgeSelection } from './test-support';

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();

  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

beforeEach(() => {
  window.history.replaceState({}, '', '/');
  initI18n('ru');
});

afterEach(cleanup);

const base: SchemaFile = {
  formatVersion: 1,
  id: 's1',
  kind: 'system',
  name: 'S',
  nodes: [
    {
      id: 'n1',
      type: 'service',
      name: 'Chat',
      props: {
        tech: 'Go',
        owner: 'team-a',
        meta: { tier: 1, tags: ['x'] },
        flag: false,
        none: null,
      },
      future: 42,
    },
    { id: 'n2', type: 'database', name: 'DB', props: { tech: 'PG' } },
    { id: 'n3', type: 'cache', name: 'Plain' },
    { id: 'n4', type: 'service', name: 'Html', props: { note: '<b>bold</b>\nsecond line' } },
  ],
  edges: [
    {
      id: 'e1',
      type: 'http',
      from: { node: 'n1' },
      to: { node: 'n2' },
      name: 'Call',
      props: { tech: 'REST', sla: '99.9' },
      weight: 3,
    },
    { id: 'e2', type: 'http', from: { node: 'n2' }, to: { node: 'n3' }, name: 'Plain' },
  ],
  layout: { nodes: {}, edges: {} },
};

function Harness({ selection }: { selection: EditorSelection }) {
  const [schema, setSchema] = useState(base);
  const apply = (change: (draft: SchemaFile) => void) => {
    const next = structuredClone(schema);

    change(next);
    setSchema(next);
  };

  return (
    <Inspector
      schema={schema}
      selection={selection}
      onUpdateNode={(id, patch) => apply((draft) => updateNode(draft, id, patch))}
      onUpdateEdge={(id, patch) => apply((draft) => updateEdge(draft, id, patch))}
      onDelete={vi.fn()}
      onSelect={vi.fn()}
    />
  );
}

function block() {
  return screen.queryByRole('region', { name: 'Прочие свойства' });
}

function pairs(element: HTMLElement) {
  return [...element.querySelectorAll('dt')].map((term) => [
    term.textContent,
    term.nextElementSibling?.textContent,
  ]);
}

describe('Inspector: other properties of a node', () => {
  it('shows props outside the type fields and an unknown node key, in file order; tech is left out', () => {
    render(<Harness selection={nodeSelection('n1')} />);
    const element = block()!;

    expect(element).toBeTruthy();
    expect(element.querySelector('dl')).toBeTruthy();
    expect(within(element).getByRole('heading', { level: 3 }).textContent).toBe('Прочие свойства');
    expect(pairs(element).map(([key]) => key)).toEqual(['owner', 'meta', 'flag', 'none', 'future']);
    expect(pairs(element)[0]).toEqual(['owner', 'team-a']);
    expect(pairs(element)[4]).toEqual(['future', '42']);
    expect(element.textContent).not.toContain('tech');
    expect(element.textContent).toContain('только чтение');
  });

  it('non-string values are shown as JSON', () => {
    render(<Harness selection={nodeSelection('n1')} />);
    const pairList = pairs(block()!);

    expect(pairList[1]![1]).toBe(JSON.stringify({ tier: 1, tags: ['x'] }, null, 2));
    expect(pairList[2]![1]).toBe('false');
    expect(pairList[3]![1]).toBe('null');
  });

  it('a string with markup is shown verbatim as text', () => {
    render(<Harness selection={nodeSelection('n4')} />);
    const element = block()!;

    expect(pairs(element)[0]![1]).toBe('<b>bold</b>\nsecond line');
    expect(element.querySelector('b')).toBeNull();
  });

  it('without unknown data there is no block', () => {
    const { unmount } = render(<Harness selection={nodeSelection('n2')} />);

    expect(block()).toBeNull();
    unmount();
    render(<Harness selection={nodeSelection('n3')} />);
    expect(block()).toBeNull();
  });

  it('editing the name keeps unknown data both in the schema and in the block', async () => {
    const spy = vi.fn();

    function handleUpdateNode(id: string, patch: Parameters<typeof updateNode>[2]) {
      const next = structuredClone(base);

      updateNode(next, id, patch);
      spy(next.nodes[0]);
    }

    render(
      <Inspector
        schema={base}
        selection={nodeSelection('n1')}
        onUpdateNode={handleUpdateNode}
        onUpdateEdge={vi.fn()}
        onDelete={vi.fn()}
        onSelect={vi.fn()}
      />,
    );
    await userEvent.type(screen.getByTestId('inspector-name'), '!');
    expect(spy).toHaveBeenCalled();
    expect(spy.mock.lastCall![0]).toMatchObject({ future: 42, props: base.nodes[0]!.props });
  });

  it('editing the name and a type field leaves the block as it was', async () => {
    render(<Harness selection={nodeSelection('n1')} />);
    const before = pairs(block()!);

    await userEvent.type(screen.getByTestId('inspector-name'), '!');
    await userEvent.type(screen.getByTestId('inspector-field-tech'), '2');
    expect(pairs(block()!)).toEqual(before);
    expect((screen.getByTestId('inspector-name') as HTMLInputElement).value).toBe('Chat!');
  });
});

describe('Inspector: other properties of an edge', () => {
  // The registry gives edge types no fields, so every prop of an edge is an other property.
  it('shows props and an unknown edge key; the known edge keys are left out', () => {
    render(<Harness selection={edgeSelection('e1')} />);
    const element = block()!;

    expect(pairs(element)).toEqual([
      ['tech', 'REST'],
      ['sla', '99.9'],
      ['weight', '3'],
    ]);
  });

  it('without unknown data there is no block', () => {
    render(<Harness selection={edgeSelection('e2')} />);
    expect(block()).toBeNull();
  });

  it('editing the name keeps unknown data', async () => {
    render(<Harness selection={edgeSelection('e1')} />);
    const before = pairs(block()!);

    await userEvent.type(screen.getByTestId('inspector-name'), '!');
    expect(pairs(block()!)).toEqual(before);
  });
});

describe('the panel slice with unknown keys', () => {
  it('the node in the slice is the same object, and an edit of another node gives no new slice', () => {
    const selection = nodeSelection('n1');
    const first = inspectorView(base, selection);

    expect(first.schema.nodes[0]).toBe(base.nodes[0]);
    const other = {
      ...base,
      nodes: base.nodes.map((node) => (node.id === 'n4' ? { ...node, name: 'x' } : node)),
    };

    expect(inspectorView(other, selection, first)).toBe(first);
  });
});

describe('numbers the app does not understand', () => {
  const textsOf = (json: string) =>
    otherNodeProperties(JSON.parse(markExactNumbers(json)) as Record<string, unknown>, [
      'tech',
    ]).map((property) => property.text);

  it('are shown with the same characters as in the file, the rest as before', () => {
    const json =
      '{"props":{"ticket":12345678901234567890,"ratio":0.1234567890123456789,' +
      '"text":"12345678901234567890","count":1.0},"ext":{"l":[1e400,-0]}}';

    expect(textsOf(json)).toEqual([
      '12345678901234567890',
      '0.1234567890123456789',
      '12345678901234567890',
      '1',
      '{\n  "l": [\n    1e400,\n    -0\n  ]\n}',
    ]);
  });

  it('a string that looks like the mark stays a string', () => {
    const text = '{"\\u0000n": "1e400"}';

    expect(textsOf(JSON.stringify({ props: { v: text, o: { v: text } } }))).toEqual([
      text,
      JSON.stringify({ v: text }, null, 2),
    ]);
  });
});
