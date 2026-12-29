import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorSelection } from '../../../common/types/editor/editor-selection';
import type { SchemaFile } from '../../../common/types/model/schema/schema';
import { initI18n } from '../../../i18n';
import { markExactNumbers } from '../../../model';
import { updateEdge, updateNode } from '../../../model/ops';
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
  const apply = (fn: (draft: SchemaFile) => void) => {
    const next = structuredClone(schema);

    fn(next);
    setSchema(next);
  };

  return (
    <Inspector
      schema={schema}
      selection={selection}
      onUpdateNode={(id, patch) => apply((d) => updateNode(d, id, patch))}
      onUpdateEdge={(id, patch) => apply((d) => updateEdge(d, id, patch))}
      onDelete={vi.fn()}
      onSelect={vi.fn()}
    />
  );
}

const node = (id: string): EditorSelection => ({ nodes: [id], edges: [] });
const edge = (id: string): EditorSelection => ({ nodes: [], edges: [id] });
const block = () => screen.queryByRole('region', { name: 'Прочие свойства' });
const pairs = (el: HTMLElement) =>
  [...el.querySelectorAll('dt')].map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]);

describe('Inspector: прочие свойства узла', () => {
  it('показывает props вне полей типа и незнакомый ключ узла, в порядке файла; tech не попадает', () => {
    render(<Harness selection={node('n1')} />);
    const el = block()!;

    expect(el).toBeTruthy();
    expect(el.querySelector('dl')).toBeTruthy();
    expect(within(el).getByRole('heading', { level: 3 }).textContent).toBe('Прочие свойства');
    expect(pairs(el).map(([k]) => k)).toEqual(['owner', 'meta', 'flag', 'none', 'future']);
    expect(pairs(el)[0]).toEqual(['owner', 'team-a']);
    expect(pairs(el)[4]).toEqual(['future', '42']);
    expect(el.textContent).not.toContain('tech');
    expect(el.textContent).toContain('только чтение');
  });

  it('значения не строки показаны как JSON', () => {
    render(<Harness selection={node('n1')} />);
    const p = pairs(block()!);

    expect(p[1]![1]).toBe(JSON.stringify({ tier: 1, tags: ['x'] }, null, 2));
    expect(p[2]![1]).toBe('false');
    expect(p[3]![1]).toBe('null');
  });

  it('строка с разметкой показана дословно как текст', () => {
    render(<Harness selection={node('n4')} />);
    const el = block()!;

    expect(pairs(el)[0]![1]).toBe('<b>bold</b>\nsecond line');
    expect(el.querySelector('b')).toBeNull();
  });

  it('без незнакомых данных блока нет', () => {
    const { unmount } = render(<Harness selection={node('n2')} />);

    expect(block()).toBeNull();
    unmount();
    render(<Harness selection={node('n3')} />);
    expect(block()).toBeNull();
  });

  it('правка названия не теряет незнакомые данные ни в схеме, ни в блоке', async () => {
    const spy = vi.fn();

    render(
      <Inspector
        schema={base}
        selection={node('n1')}
        onUpdateNode={(id, patch) => {
          const next = structuredClone(base);

          updateNode(next, id, patch);
          spy(next.nodes[0]);
        }}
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
    render(<Harness selection={node('n1')} />);
    const before = pairs(block()!);

    await userEvent.type(screen.getByTestId('inspector-name'), '!');
    await userEvent.type(screen.getByTestId('inspector-field-tech'), '2');
    expect(pairs(block()!)).toEqual(before);
    expect((screen.getByTestId('inspector-name') as HTMLInputElement).value).toBe('Chat!');
  });
});

describe('Inspector: прочие свойства связи', () => {
  // У типов связей в реестре нет полей, поэтому все props связи - «прочие».
  it('показывает props и незнакомый ключ связи; известные ключи связи не попадают', () => {
    render(<Harness selection={edge('e1')} />);
    const el = block()!;

    expect(pairs(el)).toEqual([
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
    const sel = node('n1');
    const first = inspectorView(base, sel);

    expect(first.schema.nodes[0]).toBe(base.nodes[0]);
    const other = {
      ...base,
      nodes: base.nodes.map((n) => (n.id === 'n4' ? { ...n, name: 'x' } : n)),
    };

    expect(inspectorView(other, sel, first)).toBe(first);
  });
});

describe('числа, которые приложение не понимает (SSD-844)', () => {
  const textsOf = (json: string) =>
    otherNodeProperties(JSON.parse(markExactNumbers(json)) as Record<string, unknown>, [
      'tech',
    ]).map((p) => p.text);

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
