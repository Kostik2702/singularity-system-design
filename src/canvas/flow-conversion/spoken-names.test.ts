import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { SchemaEdge } from '@/common/types/model/schema/schema';
import { createEditorStore } from '@/editor';
import { i18n, initI18n, setLanguage } from '@/i18n';
import { sampleSchema } from '@/canvas/testing/fixtures';
import { mountSheet, stubSheetDom } from '@/canvas/testing/fixtures-dom';
import * as spokenModule from './spoken-names';
import { currentLanguage, spokenEdge, spokenNames } from './spoken-names';

const NO_NAME = undefined;

// Counts how often the sheet makes the spoken names; the module's own calls are not seen, the importers' are.
vi.mock('./spoken-names', async (importOriginal) => {
  const original = await importOriginal<typeof import('./spoken-names')>();

  return { ...original, spokenNames: vi.fn(original.spokenNames) };
});

beforeAll(() => {
  initI18n('en');
  stubSheetDom();
});

afterEach(cleanup);

function edge(name: string | undefined): SchemaEdge {
  const unnamed = { id: 'e', type: 'http', from: { node: 'a' }, to: { node: 'b' } } as SchemaEdge;

  if (name === undefined) {
    return unnamed;
  }

  return { ...unnamed, name };
}

describe('spokenNames', () => {
  it('asks t for the node and the edge with the names it was given', () => {
    const t = vi.fn((key: string, options?: object) => `${key}|${JSON.stringify(options)}`);
    const spoken = spokenNames(t as never);

    expect(spoken.node('Chat')).toBe('editor.canvas.node|{"name":"Chat"}');
    expect(spoken.edge('Orders', 'A', 'B')).toBe(
      'editor.canvas.edge|{"name":"Orders","source":"A","target":"B"}',
    );
    expect(spoken.edge(NO_NAME, 'A', 'B')).toBe(
      'editor.canvas.edgeUnnamed|{"source":"A","target":"B"}',
    );
  });

  it('speaks in the language of the t it was made with, not of the app', () => {
    const ru = spokenNames(i18n.getFixedT('ru'));
    const en = spokenNames(i18n.getFixedT('en'));

    expect(ru.node('X')).toBe('Узел X');
    expect(en.node('X')).toBe('Node X');
  });

  it('currentLanguage follows the language of the app when it changes', async () => {
    expect(currentLanguage.node('X')).toBe('Node X');

    try {
      await act(() => setLanguage('ru'));
      expect(currentLanguage.node('X')).toBe('Узел X');
    } finally {
      await act(() => setLanguage('en'));
    }

    expect(currentLanguage.node('X')).toBe('Node X');
  });
});

describe('spokenEdge', () => {
  it('tells the own name trimmed, and the ends alone for no name', () => {
    expect(spokenEdge(edge(' x '), { source: 'A', target: 'B' }, currentLanguage)).toBe(
      'Edge x from A to B',
    );
    expect(spokenEdge(edge('Orders'), { source: 'A', target: 'B' }, currentLanguage)).toBe(
      'Edge Orders from A to B',
    );

    for (const name of [undefined, '', '  ']) {
      expect(spokenEdge(edge(name), { source: 'A', target: 'B' }, currentLanguage)).toBe(
        'Edge from A to B',
      );
    }
  });
});

describe('the identity of the spoken names in the sheet depends on t only', () => {
  const made = () => vi.mocked(spokenModule.spokenNames);
  const spokenNode = () =>
    screen
      .getAllByTestId('canvas-node')[0]
      ?.closest('.react-flow__node')
      ?.getAttribute('aria-label');

  it('edits and selection keep the same one; another language makes a new one', async () => {
    made().mockClear();
    const store = mountSheet(createEditorStore(sampleSchema()));
    const afterMount = made().mock.calls.length;

    expect(afterMount).toBeGreaterThan(0);
    const mountedTranslate = made().mock.calls.at(-1)?.[0];

    await act(async () => store.getState().select({ nodes: ['n_ui'], edges: [] }));
    await act(async () =>
      store.getState().dispatch({ type: 'updateNode', id: 'n_ui', patch: { name: 'Renamed' } }),
    );
    expect(made().mock.calls.length).toBe(afterMount);
    expect(spokenNode()).toContain('Node ');

    try {
      await act(() => setLanguage('ru'));
      expect(made().mock.calls.length).toBeGreaterThan(afterMount);
      expect(made().mock.calls.at(-1)?.[0]).not.toBe(mountedTranslate);
      expect(spokenNode()).toContain('Узел ');
    } finally {
      await act(() => setLanguage('en'));
    }
  });
});
