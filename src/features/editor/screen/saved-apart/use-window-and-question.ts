import { useEffect, useRef, useState } from 'react';
import type {
  AskedSavedApartSchema,
  SavedApartSchema,
  SavedApartWindowProps,
} from '../../../../common/types/features/editor/saved-apart';
import { useAppContext } from '../../../app-context';
import { watchForWay } from './watch-for-way';

/** What the window and its delete question are about now. */
export function useWindowAndQuestion({ model, lacksContracts }: SavedApartWindowProps) {
  const { storage } = useAppContext();
  const [shown, setShown] = useState<SavedApartSchema | null>(null);
  const [asking, setAsking] = useState<AskedSavedApartSchema | null>(null);
  const latest = useRef(model);

  useEffect(() => {
    latest.current = model;
  });

  const next = model.returned[0];
  const isWaiting = next !== undefined && shown === null && asking === null;

  useEffect(() => {
    if (!isWaiting) {
      return;
    }

    return watchForWay({ latest, id: next, storage, lacksContracts, show: setShown });
  }, [isWaiting, next, storage, lacksContracts]);

  const schemas = model.project.manifest.schemas;

  // deleted or lost again while the window or its question was up: the text is not true any more
  if (shown !== null && !model.returned.includes(shown.id)) {
    setShown(null);
  }

  const asked = asking === null ? undefined : schemas.find((entry) => entry.id === asking.id);

  if (asking !== null && asked === undefined) {
    setAsking(null);
  }

  return { shown, setShown, asking, setAsking, asked };
}
