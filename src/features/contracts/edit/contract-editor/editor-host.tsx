import { useLayoutEffect, useMemo, useState } from 'react';
import type { EditorHostProps } from '@/common/types/features/contracts/edit/contract-editor';
import {
  EditCommandsContext,
  EditDataContext,
  createEditDataSource,
} from '@/features/contracts/edit/edit-context';
import { ContractEditor } from './contract-editor';

/**
 * Commands and `t` stay the same between keystrokes and only the data changes, so typing
 * does not re-render the form. See docs/code/contracts-editing.md.
 */
export function EditorHost({ data, commandsFor, t, form, missing }: EditorHostProps) {
  const edgeId = data.edge.id;
  const { contractId } = data;
  const commands = useMemo(
    () => ({ ...commandsFor(edgeId, contractId), t }),
    [commandsFor, edgeId, contractId, t],
  );
  const [source] = useState(() => createEditDataSource(data));

  // Readers see the new data in this same pass, so an input gets its value with the keystroke.
  // Subscribers are told after commit, and only those whose slice changed re-render.
  source.put(data);

  useLayoutEffect(() => {
    source.notify();
  }, [source, data]);

  return (
    <EditCommandsContext.Provider value={commands}>
      <EditDataContext.Provider value={source}>
        <ContractEditor form={form} missing={missing} />
      </EditDataContext.Provider>
    </EditCommandsContext.Provider>
  );
}
