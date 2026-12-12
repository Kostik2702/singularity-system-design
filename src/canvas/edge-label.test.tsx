import { cleanup, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createEditorStore } from '../editor';
import { initI18n } from '../i18n';
import { sampleSchema } from './fixtures';
import { mountSheet, stubSheetDom } from './fixtures-dom';
import { EDGE_LABEL_MAX_WIDTH } from './metrics';

beforeAll(() => {
  initI18n('en');
  stubSheetDom();
});
afterEach(cleanup);

const LONG = 'Synchronous request to reconcile the payment ledger with the bank';

describe('EdgeLabel: a long name', () => {
  function label() {
    const schema = sampleSchema();
    schema.edges[0]!.name = LONG;
    mountSheet(createEditorStore(schema));
    return screen.getByTestId('canvas-edge-label');
  }

  it('is held to 240 px of the sheet and wraps instead of running on one line', () => {
    const el = label();
    expect(EDGE_LABEL_MAX_WIDTH).toBe(240);
    expect(el.style.maxWidth).toBe('240px');
    expect(el.className).toContain('wrap-anywhere');
    expect(el.className).not.toContain('whitespace-nowrap');
  });

  it('carries the whole text in a title', () => {
    const el = label();
    expect(el.textContent).toBe(LONG);
    expect(el.getAttribute('title')).toBe(LONG);
  });
});
