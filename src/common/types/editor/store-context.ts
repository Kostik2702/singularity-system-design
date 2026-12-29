import type { StoreApi } from 'zustand/vanilla';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { History } from './history';
import type { EditorState } from './store';

/** What one editor store keeps between the calls of its methods. */
export interface EditorStoreContext {
  readonly history: History;
  /** `EditorStoreOptions.now`, or `Date.now`. */
  readonly now: () => number;
  readonly get: StoreApi<EditorState>['getState'];
  readonly set: StoreApi<EditorState>['setState'];
  /** The ids of the edges the schema has had in this session (3.2.7). */
  readonly knownEdgeIds: Set<string>;
  /** The array of edges `knownEdgeIds` was last topped up from. */
  seenEdges: SchemaFile['edges'] | null;
  /**
   * Identifies the load of the contracts whose result may still be taken: the begin makes a new one, the cancel
   * and the replacement of the schema retire it.
   */
  loadToken: number;
}
