import { useId, useRef, useState } from 'react';
import type {
  NameEditorContext,
  NameEditorState,
} from '@/common/types/features/editor/left-panel/name-editor';
import type { SchemaNameEditorProps } from '@/common/types/features/editor/left-panel/schema-list';
import { isNameTaken } from './schema-names';
import { useNameFocus } from './use-name-focus';

export function useNameEditor(props: SchemaNameEditorProps): NameEditorState {
  const { initial, unchanged, otherNames, onSubmit, onCancel, onLeaving } = props;
  const [value, setValue] = useState(initial);
  const [isInvalid, setInvalid] = useState(false);
  // The names at submit, `null` when nothing is being written. The list gets the new schema before
  // the write answers, and the field must not report it as a duplicate of itself.
  const [sentNames, setSentNames] = useState<readonly string[] | null>(null);
  const isPending = sentNames !== null;
  const errorId = useId();
  const duplicateId = useId();
  // Refs, not state: Enter and then blur on unmount come in the same task.
  const isRunning = useRef(false);
  const isClosed = useRef(false);
  const focus = useNameFocus(isPending);
  const isDuplicate = value.trim() !== '' && isNameTaken(value, sentNames ?? otherNames);

  function changeValue(next: string) {
    setValue(next);
    setInvalid(false);
  }

  const context: NameEditorContext = {
    ...focus,
    value,
    unchanged,
    otherNames,
    isDuplicate,
    isRunning,
    isClosed,
    setInvalid,
    setSentNames,
    onSubmit,
    onCancel,
    onLeaving,
  };

  return {
    ref: focus.ref,
    context,
    value,
    isInvalid,
    isDuplicate,
    isPending,
    errorId,
    duplicateId,
    changeValue,
  };
}
