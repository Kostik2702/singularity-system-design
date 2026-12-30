import type { ReactFlowInstance } from '@xyflow/react';
import type { RefObject } from 'react';
import type { EditorSelection } from '@/common/types/editor/editor-selection';
import type { EditorState } from '@/common/types/editor/store';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { CommandDeps } from './command-deps';
import type { ConnectDeps } from './connect';
import type { NodeChangeDeps } from './node/node-moves';
import type { Point } from './point';
import type { SelectionDeps } from './selection-changes';

export interface DrawnState {
  schema: SchemaFile;
  selection: EditorSelection;
  dragged: ReadonlyMap<string, Point>;
}

export interface SheetStore {
  schema: SchemaFile;
  selection: EditorSelection;
  dispatch: EditorState['dispatch'];
  select: EditorState['select'];
}

export interface ChangeWiring {
  deps: CommandDeps;
  selectionDeps: SelectionDeps;
  getSchema: () => SchemaFile;
  connectDeps: ConnectDeps;
}

export interface DragWiring {
  draggedRef: RefObject<ReadonlyMap<string, Point>>;
  updateDragged: NodeChangeDeps['setDragged'];
  resync: (ids: readonly string[]) => void;
}

export interface DropWiring {
  deps: CommandDeps;
  getSchema: () => SchemaFile;
  selectionDeps: SelectionDeps;
  screenToFlowPosition: ReactFlowInstance['screenToFlowPosition'];
}
