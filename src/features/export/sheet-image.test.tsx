import { describe, expect, it } from 'vitest';
import type { SchemaFile } from '../../model';
import { paneSize } from './sheet-image';

function schemaWith(bottomType: string): SchemaFile {
  return {
    formatVersion: 1,
    id: 'sch_1',
    kind: 'architecture',
    name: 'Test',
    nodes: [
      { id: 'n_top', type: 'service', name: 'Top' },
      { id: 'n_bottom', type: bottomType, name: 'Bottom' },
    ],
    edges: [],
    layout: { nodes: { n_top: { x: 0, y: 0 }, n_bottom: { x: 0, y: 400 } }, edges: {} },
  };
}

const stamp = { projectName: 'P', index: 1, total: 1, modified: '2026-01-01T00:00:00Z' };

// Width: nodes 184 wide -> 184 * 1.25 + 96 = 326, below the stamp's minimum 320 + 32 = 352.
describe('paneSize', () => {
  it('without notes the lowest node ends at 400 + 64 = 464: 464 * 1.25 + 96 = 676', () => {
    expect(paneSize({ schema: schemaWith('service'), stamp })).toEqual({ width: 352, height: 676 });
  });

  it('a note at the bottom ends at 400 + 88 = 488: 488 * 1.25 + 96 = 706', () => {
    expect(paneSize({ schema: schemaWith('note'), stamp })).toEqual({ width: 352, height: 706 });
  });
});
