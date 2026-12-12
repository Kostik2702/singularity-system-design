import { cleanup, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createEditorStore } from '../editor';
import { initI18n } from '../i18n';
import { sampleSchema } from './fixtures';
import { mountSheet, stubSheetDom } from './fixtures-dom';

beforeAll(() => {
  initI18n('en');
  stubSheetDom();
});
afterEach(cleanup);

const LONG = 'Mobile application backend gateway for the long-running payment reconciliation';

function mountWithLongName() {
  const schema = sampleSchema();
  schema.nodes[0]!.name = LONG;
  mountSheet(createEditorStore(schema));
  const node = screen
    .getAllByTestId('canvas-node')
    .find((el) => el.getAttribute('data-node-id') === 'n_ui') as HTMLElement;
  return node;
}

describe('SchemaNode: a long name', () => {
  it('wraps the name on two lines at most and keeps the type on one', () => {
    const node = mountWithLongName();
    const name = node.querySelector('[data-testid="canvas-node-name"]') as HTMLElement;
    expect(name.textContent).toBe(LONG);
    expect(name.className).toContain('line-clamp-2');
    expect(name.className).toContain('wrap-anywhere');
    expect(name.className).not.toContain('truncate');
    const type = name.nextElementSibling as HTMLElement;
    expect(type.textContent).toBe('client');
    expect(type.className).toContain('truncate');
  });

  it('carries the whole name in a title, and the screen reader still hears it whole', () => {
    const node = mountWithLongName();
    expect(node.getAttribute('title')).toBe(LONG);
    expect(node.closest('.react-flow__node')?.getAttribute('aria-label')).toBe(`Node ${LONG}`);
  });

  it('gives a note the title too', () => {
    mountSheet(createEditorStore(sampleSchema()));
    const note = screen
      .getAllByTestId('canvas-node')
      .find((el) => el.getAttribute('data-node-id') === 'n_note') as HTMLElement;
    expect(note.getAttribute('title')).toBe('Remember the retries');
  });
});
