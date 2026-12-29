import type { SchemaFile } from '../model/schema/schema';
import type { CommandDeps } from './command-deps';

/** What React Flow gives of a finished connection; the sides it was dragged between are not stored. */
export interface ConnectionLike {
  source: string;
  target: string;
}

/** What a warning about two identical edges says: the names of the two nodes and the label of the type. */
export interface DuplicateEdge {
  from: string;
  to: string;
  type: string;
}

export interface ConnectDeps extends CommandDeps {
  getSchema: () => SchemaFile;
  newId: () => string;
}

/** Where a connection drag ended, as far as the sheet needs it. */
export interface ConnectionEnd {
  /** The node the drag started at; null when React Flow reports no connection. */
  from: string | null;
  /** The drag ended on a connection point or inside its pull radius: `onConnect` has handled it (or refused it). */
  onHandle: boolean;
  /** The node under the pointer, null over the empty sheet. */
  over: string | null;
}
