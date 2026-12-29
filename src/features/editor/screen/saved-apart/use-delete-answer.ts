import { useRef, type RefObject } from 'react';
import type { DeleteAnswerInput } from '@/common/types/features/editor/saved-apart';
import { focusRow, neighbours, screenOf } from '@/features/editor/left-panel';
import { afterTwoTicks } from './after-two-ticks';

/** After the question gave the focus back. Not once the screen is gone. */
function focusLater(isAlive: () => boolean, focus: () => void) {
  afterTwoTicks(() => {
    if (isAlive()) {
      focus();
    }
  });
}

/** Whether the screen that holds `anchor` still stands, asked later. */
function screenOfAnchor(anchor: RefObject<HTMLElement | null>): () => boolean {
  const node = anchor.current;

  if (node === null) {
    throw new Error('The window of a schema saved apart is not on the screen');
  }

  return screenOf(node);
}

/** What the answers of the delete question do, and where the focus goes after them. */
export function useDeleteAnswer({ model, asking, setAsking }: DeleteAnswerInput) {
  /** The delete under way, asked by the question: `closeQuestion` comes right after `confirm`. */
  const removing = useRef<Promise<boolean> | null>(null);
  /** A node of this screen, for `screenOf`. */
  const anchor = useRef<HTMLSpanElement>(null);
  const confirm = (id: string) => {
    // asked now: a delete of the open schema draws the screen anew
    const isAlive = screenOfAnchor(anchor);
    // the row of the window that was there may be gone with the schema: as after a delete from the list
    const rows = neighbours(model.project.manifest.schemas, id);

    removing.current = model.remove(id).then((result) => {
      if (result.ok) {
        focusLater(isAlive, () => focusRow(rows));
      }

      return result.ok;
    });
  };

  const closeQuestion = () => {
    const opener = asking?.opener;
    const isAlive = screenOfAnchor(anchor);
    const removed = removing.current ?? Promise.resolve(false);

    removing.current = null;
    setAsking(null);
    // not removed, cancelled or refused: back to where the focus was
    void removed.then((isRemoved) => {
      if (!isRemoved) {
        focusLater(isAlive, () => {
          if (opener?.isConnected) {
            opener.focus();
          }
        });
      }
    });
  };

  return { anchor, confirm, closeQuestion };
}
