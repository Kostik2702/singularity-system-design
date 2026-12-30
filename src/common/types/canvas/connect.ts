import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { CommandDeps } from './command-deps';
import type { PlacedNode } from './node/palette-drop';
import type { Point } from './point';

/** What React Flow gives of a finished connection; the sides it was dragged between are not stored. */
export interface ConnectionLike {
  source: string;
  target: string;
}

/** `from` and `to` are the names of the nodes, `type` is the label of the edge type. */
export interface DuplicateEdge {
  from: string;
  to: string;
  type: string;
}

export interface ConnectDeps extends CommandDeps {
  getSchema: () => SchemaFile;
  newId: () => string;
}

export interface ConnectionEnd {
  /** The node the drag started at; null when React Flow reports no connection. */
  from: string | null;
  /** The drag ended on a connection point or inside its pull radius: `onConnect` has handled it (or refused it). */
  isOnHandle: boolean;
  /** The node under the pointer, null over the empty sheet. */
  over: string | null;
}

export interface ConnectTargetNode extends PlacedNode {
  id: string;
}

export interface ConnectDrag {
  fromId: string;
  toId: string | null;
  to: Point;
}
