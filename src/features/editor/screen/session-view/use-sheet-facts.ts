import { useSyncExternalStore } from 'react';
import type { Session } from '../../../../common/types/features/editor/project-session';
import type { SheetFacts } from '../../../../common/types/features/editor/session-view';
import type { Project } from '../../../../common/types/storage/project';
import { useEditor } from '../../../../editor';

/** Only what the screen itself shows: the schema and the selection are read where they are used. */
export function useSheetFacts(session: Session, project: Project): SheetFacts {
  const { persistence } = session;
  const sheetName = useEditor((state) => state.schema.name);
  const nodeCount = useEditor((state) => state.schema.nodes.length);
  const edgeCount = useEditor((state) => state.schema.edges.length);
  const canUndo = useEditor((state) => state.canUndo);
  const canRedo = useEditor((state) => state.canRedo);
  const saveState = useSyncExternalStore(persistence.subscribe, () => persistence.status);
  const { schemas } = project.manifest;
  const entryIndex = schemas.findIndex((entry) => entry.id === session.schemaId);
  // The name in the project list is the current one: a rename does not touch the editor's copy.
  const schemaName = schemas[entryIndex]?.name ?? sheetName;

  return { nodeCount, edgeCount, canUndo, canRedo, saveState, entryIndex, schemaName };
}
