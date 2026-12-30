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

function selectNode(id: string): EditorSelection {
  return { nodes: [id], edges: [] };
}

function edge(id: string): EditorSelection {
  return { nodes: [], edges: [id] };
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

describe('Inspector: прочие свойства узла', () => {
  it('показывает props вне полей типа и незнакомый ключ узла, в порядке файла; tech не попадает', () => {
    render(<Harness selection={selectNode('n1')} />);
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

  it('значения не строки показаны как JSON', () => {
    render(<Harness selection={selectNode('n1')} />);
    const pairList = pairs(block()!);

    expect(pairList[1]![1]).toBe(JSON.stringify({ tier: 1, tags: ['x'] }, null, 2));
    expect(pairList[2]![1]).toBe('false');
    expect(pairList[3]![1]).toBe('null');
  });

  it('строка с разметкой показана дословно как текст', () => {
    render(<Harness selection={selectNode('n4')} />);
    const element = block()!;

    expect(pairs(element)[0]![1]).toBe('<b>bold</b>\nsecond line');
    expect(element.querySelector('b')).toBeNull();
  });

  it('без незнакомых данных блока нет', () => {
    const { unmount } = render(<Harness selection={selectNode('n2')} />);

    expect(block()).toBeNull();
    unmount();
    render(<Harness selection={selectNode('n3')} />);
    expect(block()).toBeNull();
  });

  it('правка названия не теряет незнакомые данные ни в схеме, ни в блоке', async () => {
    const spy = vi.fn();

    function handleUpdateNode(id: string, patch: Parameters<typeof updateNode>[2]) {
      const next = structuredClone(base);

      updateNode(next, id, patch);
      spy(next.nodes[0]);
    }

    render(
      <Inspector
        schema={base}
        selection={selectNode('n1')}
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

  it('правка названия и поля типа оставляет блок прежним', async () => {
    render(<Harness selection={selectNode('n1')} />);
    const before = pairs(block()!);

    await userEvent.type(screen.getByTestId('inspector-name'), '!');
    await userEvent.type(screen.getByTestId('inspector-field-tech'), '2');
    expect(pairs(block()!)).toEqual(before);
    expect((screen.getByTestId('inspector-name') as HTMLInputElement).value).toBe('Chat!');
  });
});

describe('Inspector: прочие свойства связи', () => {
  // The registry gives edge types no fields, so every prop of an edge is an other property.
  it('показывает props и незнакомый ключ связи; известные ключи связи не попадают', () => {
    render(<Harness selection={edge('e1')} />);
    const element = block()!;

    expect(pairs(element)).toEqual([
      ['tech', 'REST'],
      ['sla', '99.9'],
      ['weight', '3'],
    ]);
  });

  it('без незнакомых данных блока нет', () => {
    render(<Harness selection={edge('e2')} />);
    expect(block()).toBeNull();
  });

  it('правка названия не теряет незнакомые данные', async () => {
    render(<Harness selection={edge('e1')} />);
    const before = pairs(block()!);

    await userEvent.type(screen.getByTestId('inspector-name'), '!');
    expect(pairs(block()!)).toEqual(before);
  });
});

describe('срез панели с незнакомыми ключами', () => {
  it('узел в срезе - тот же объект, а правка чужого узла не даёт новый срез', () => {
    const selection = selectNode('n1');
    const first = inspectorView(base, selection);

    expect(first.schema.nodes[0]).toBe(base.nodes[0]);
    const other = {
      ...base,
      nodes: base.nodes.map((node) => (node.id === 'n4' ? { ...node, name: 'x' } : node)),
    };

    expect(inspectorView(other, selection, first)).toBe(first);
  });
});

describe('числа, которые приложение не понимает (SSD-844)', () => {
  const textsOf = (json: string) =>
    otherNodeProperties(JSON.parse(markExactNumbers(json)) as Record<string, unknown>, [
      'tech',
    ]).map((property) => property.text);

  it('показаны теми же знаками, что в файле, остальные как раньше', () => {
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

  it('строка с видом метки остаётся строкой', () => {
    const text = '{"\\u0000n": "1e400"}';

    expect(textsOf(JSON.stringify({ props: { v: text, o: { v: text } } }))).toEqual([
      text,
      JSON.stringify({ v: text }, null, 2),
    ]);
  });
});
