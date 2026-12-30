import { cleanup } from '@testing-library/react';
import type { ReactFlowProps } from '@xyflow/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initI18n } from '@/i18n';
import { mountSheet } from './testing/fixtures-dom';

// `jsdom` cannot run the zoom of `d3`, so a double click cannot show whether it zooms: the test reads the
// prop the sheet gives React Flow, whose default is "zoom in on a double click".
const flow = vi.hoisted(() => ({ props: null as unknown }));

vi.mock('@xyflow/react', async (importOriginal) => {
  const { withCapturedReactFlow } = await import('./testing/fixtures-dom');

  return withCapturedReactFlow(await importOriginal<typeof import('@xyflow/react')>(), flow);
});

beforeAll(() => initI18n('en'));

afterEach(() => {
  cleanup();
  flow.props = null;
});

describe('Canvas: a double click', () => {
  it('does not zoom the sheet', () => {
    mountSheet();
    expect((flow.props as ReactFlowProps).zoomOnDoubleClick).toBe(false);
  });
});
