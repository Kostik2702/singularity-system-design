// The edges and the contracts file of Alpha, typed by hand.
import type { SchemaEdge } from '@/common/types/model/schema/schema';

/** The edge `e1` and its contract, as the two files name them. */
export const DIRECT = { from: 'a', side: { from: 'FROM-A', to: 'TO-B' } };
export const REVERSED = { from: 'b', side: { from: 'TO-B', to: 'FROM-A' } };

export const E1: SchemaEdge = {
  id: 'e1',
  type: 'http',
  from: { node: 'a' },
  to: { node: 'b' },
  contractCount: 1,
};

/** After the reversal of `e1` this one goes the same way between the same nodes. */
export const TWIN: SchemaEdge = { id: 'e2', type: 'http', from: { node: 'b' }, to: { node: 'a' } };

export function contractsText(schemaId: string, patch: object = {}, file: object = {}) {
  return `${JSON.stringify({
    formatVersion: 1,
    schemaId,
    edges: {
      e1: [
        {
          id: 'c1',
          form: 'http',
          method: 'GET',
          path: '/x',
          responsibility: DIRECT.side,
          ...patch,
        },
      ],
    },
    ...file,
  })}\n`;
}

export interface Options {
  autosave?: boolean;
  /** The contracts file of Alpha as text; null: there is none. */
  contracts?: string | null | ((ids: Record<'alpha' | 'beta', string>) => string);
  hasTwin?: boolean;
}
