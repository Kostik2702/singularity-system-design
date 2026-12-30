import type { SavedApartWindowProps } from '@/common/types/features/editor/screen/saved-apart';
import { DeleteSchemaDialog } from '@/features/editor/left-panel';
import { afterTwoTicks } from '@/features/app-context';
import { SavedApartDialog } from './saved-apart-dialog';
import { useDeleteAnswer } from './use-delete-answer';
import { useWindowAndQuestion } from './use-window-and-question';

/** One schema of `returned` at a time, the oldest first. */
export function SavedApartWindow({ model, lacksContracts }: SavedApartWindowProps) {
  const { shown, setShown, asking, setAsking, asked } = useWindowAndQuestion({
    model,
    lacksContracts,
  });

  const keep = () => {
    if (shown === null) {
      return;
    }

    setShown(null);
    model.takeReturned(shown.id);
  };

  const openQuestion = () => {
    setAsking((now) => (now === null ? null : { ...now, open: true }));
  };

  const askDelete = () => {
    if (shown === null) {
      return;
    }

    keep();
    setAsking({ ...shown, open: false });
    // After the window gave the focus back: the question takes it from there
    afterTwoTicks(openQuestion);
  };

  const { anchor, confirm, closeQuestion } = useDeleteAnswer({ model, asking, setAsking });
  const schemas = model.project.manifest.schemas;
  const name = schemas.find((entry) => entry.id === shown?.id)?.name ?? '';

  return (
    <>
      <span ref={anchor} hidden />
      <SavedApartDialog shown={shown} name={name} onKeep={keep} onDelete={askDelete} />
      <DeleteSchemaDialog
        schemas={schemas}
        schema={asking?.open ? (asked ?? null) : null}
        onConfirm={(entry) => confirm(entry.id)}
        onClose={closeQuestion}
      />
    </>
  );
}
