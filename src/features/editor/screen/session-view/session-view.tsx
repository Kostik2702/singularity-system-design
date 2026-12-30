import { useRef, useState } from 'react';
import type { MaybeSessionViewProps } from '@/common/types/features/editor/screen/session-view';
import { EditorProvider } from '@/editor';
import { EditorFrame } from '@/features/editor/screen/editor-layout';
import { SessionColumn } from './session-column';
import { useExportWish } from './use-export-wish';
import { useKeptFocus } from './use-kept-focus';
import { ViewSwitch } from './view-switch/view-switch';

/**
 * The key starts every opening from a clean subtree. The left column and the wish to export stand
 * above it, so what is begun there outlives a change of the schema.
 */
export function SessionView({ session, children, ...props }: MaybeSessionViewProps) {
  const { model } = props;
  const addRef = useRef<((type: string) => void) | null>(null);
  const [contractsOf, onContracts] = useState<number | null>(null);
  const { isExportOpen, onExportOpen } = useExportWish(session, model);
  const { keepTarget, dropTarget } = useKeptFocus(session?.key);
  // The contracts view has no left column
  const isColumnShown = session === null || contractsOf !== session.key;
  const column = (
    <SessionColumn
      model={model}
      session={session}
      addRef={addRef}
      onBlurCapture={keepTarget}
      onFocusCapture={dropTarget}
    />
  );
  let sheet = children;

  if (session !== null) {
    sheet = (
      <EditorProvider key={session.key} store={session.store}>
        <ViewSwitch
          {...props}
          session={session}
          addRef={addRef}
          isExportOpen={isExportOpen}
          onExportOpen={onExportOpen}
          onContracts={onContracts}
        />
      </EditorProvider>
    );
  }

  return <EditorFrame left={isColumnShown ? column : null}>{sheet}</EditorFrame>;
}
