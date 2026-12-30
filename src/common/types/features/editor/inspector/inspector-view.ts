import type { EditorSelection } from '@/common/types/editor/editor-selection';
import type { ContractEntry, ChainContractEntry } from '@/common/types/model/contracts/selection';
import type { SchemaFile } from '@/common/types/model/schema/schema';

/**
 * Of the layout it reads only whether the selected link has hand-set bends (`hasBends`: its
 * `waypoints` is not empty).
 */
export interface InspectorSchema extends Pick<SchemaFile, 'nodes' | 'edges'> {
  hasBends?: boolean;
}

/** The count comes from the schema index: the contracts document is not read. */
export type InspectorEntry = Exclude<ContractEntry, ChainContractEntry> | InspectorChainEntry;

export interface InspectorChainEntry extends ChainContractEntry {
  names: InspectorChainNames;
}

export interface InspectorChainNames {
  first: string;
  second: string;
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
