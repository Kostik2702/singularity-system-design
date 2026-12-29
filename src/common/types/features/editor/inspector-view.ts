import type { EditorSelection } from '@/common/types/editor/editor-selection';
import type { ContractEntry, ChainContractEntry } from '@/common/types/model/contracts/selection';
import type { SchemaFile } from '@/common/types/model/schema/schema';

/**
 * The part of the schema the inspector reads: nodes and edges, and of the layout only whether the
 * selected link has hand-set bends (`bends`: its `waypoints` is not empty).
 */
export interface InspectorSchema extends Pick<SchemaFile, 'nodes' | 'edges'> {
  bends?: boolean;
}

/**
 * Whether the selection opens the contracts view (FR-03). The number comes from the index of the schema,
 * the document of the contracts is not read (FR-124). A chain carries the names its button shows.
 */
export type InspectorEntry = Exclude<ContractEntry, ChainContractEntry> | InspectorChainEntry;

export interface InspectorChainEntry extends ChainContractEntry {
  names: InspectorChainNames;
}

export interface InspectorChainNames {
  a: string;
  b: string;
  queue: string;
}

export interface InspectorView {
  schema: InspectorSchema;
  selection: EditorSelection;
  entry: InspectorEntry;
}

export interface LastInspectorSnapshot {
  schema: SchemaFile;
  selection: EditorSelection;
  view: InspectorView;
}
