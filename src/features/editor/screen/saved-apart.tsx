import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { isOverlayOpen } from '../../../canvas';
import { useTranslation } from '../../../i18n';
import type { Project } from '../../../storage/projects';
import { Button } from '../../../ui/components/button';
import { Dialog } from '../../../ui/components/dialog';
import { useAppContext } from '../../app-context';
import { DeleteSchemaDialog, focusRow, neighbours, screenOf } from '../left-panel';
import { pointerIdle } from './project-session';
import type { EditorSession } from './use-editor-session';

/** How often a waiting window looks whether its way is clear: it comes within 500 ms (NFR-3). */
const LOOK_MS = 50;

/** The focus is where text is typed. */
function typing(): boolean {
  return !!document.activeElement?.closest(
    'textarea, input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=range]), [contenteditable]:not([contenteditable="false"])',
  );
}

/** FR-16: what a window about the schema `id` waits for. */
function hindered(model: EditorSession, id: string): boolean {
  const status = model.session?.schemaId === id ? model.session.persistence.status : undefined;
  return (
    // the write of this very schema goes on, or it failed: its contracts may still be on their way (G-54)
    status === 'saving' ||
    status === 'error' ||
    model.busy ||
    model.closing ||
    !pointerIdle() ||
    typing() ||
    isOverlayOpen()
  );
}

/** A held key or the second click of a double one does not answer the window (FR-17). */
const ignoreRepeat = (event: KeyboardEvent) => {
  if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
};

interface Shown {
  id: string;
  lacks: boolean;
  /** Where the focus was before the window. */
  opener: HTMLElement | null;
}

/**
 * The window "Diagram saved separately" for the oldest schema of `returned`, one at a time (FR-11), and the delete
 * question that its "Delete diagram" asks (FR-18).
 */
export function SavedApartWindow({
  model,
  lacksContracts,
}: {
  model: EditorSession;
  lacksContracts(
    storage: ReturnType<typeof useAppContext>['storage'],
    project: Project,
    id: string,
  ): Promise<boolean>;
}) {
  const { t } = useTranslation();
  const { storage } = useAppContext();
  const [shown, setShown] = useState<Shown | null>(null);
  const [asking, setAsking] = useState<(Shown & { open: boolean }) | null>(null);
  const latest = useRef(model);
  useEffect(() => {
    latest.current = model;
  });

  const next = model.returned[0];
  const waiting = next !== undefined && shown === null && asking === null;
  useEffect(() => {
    if (!waiting) return;
    let looking = false;
    let cancelled = false;
    const timer = setInterval(() => {
      if (looking || hindered(latest.current, next)) return;
      looking = true;
      void lacksContracts(storage, latest.current.project, next).then((lacks) => {
        looking = false;
        // the hindrance may have come while the disk was read
        if (cancelled || hindered(latest.current, next)) return;
        const active = document.activeElement;
        setShown({ id: next, lacks, opener: active instanceof HTMLElement ? active : null });
      });
    }, LOOK_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [waiting, next, storage, lacksContracts]);

  const schemas = model.project.manifest.schemas;
  // deleted or lost again while the window or its question was up: the text is not true any more
  if (shown !== null && !model.returned.includes(shown.id)) setShown(null);
  const asked = asking === null ? undefined : schemas.find((e) => e.id === asking.id);
  if (asking !== null && asked === undefined) setAsking(null);

  const keep = () => {
    if (shown === null) return;
    setShown(null);
    model.takeReturned(shown.id);
  };
  const askDelete = () => {
    if (shown === null) return;
    keep();
    setAsking({ ...shown, open: false });
    // after the window gave the focus back: the question takes it from there
    setTimeout(() => setTimeout(() => setAsking((now) => now && { ...now, open: true }), 0), 0);
  };
  /** The delete under way, asked by the question: `answered` comes right after `confirm`. */
  const removing = useRef<Promise<boolean> | null>(null);
  /** A node of this screen, for `screenOf`. */
  const anchor = useRef<HTMLSpanElement>(null);
  /** After two ticks: the question gives the focus back after the first one. Not once the screen is gone. */
  const focusLater = (alive: () => boolean, focus: () => void) =>
    setTimeout(() => setTimeout(() => alive() && focus(), 0), 0);
  const confirm = (id: string) => {
    // asked now: a delete of the open schema draws the screen anew
    const alive = screenOf(anchor.current!);
    // the row of the window that was there may be gone with the schema: as after a delete from the list
    const rows = neighbours(schemas, id);
    removing.current = model.remove(id).then((result) => {
      if (result.ok) focusLater(alive, () => focusRow(rows));
      return result.ok;
    });
  };
  const answered = () => {
    const opener = asking?.opener;
    const alive = screenOf(anchor.current!);
    const removed = removing.current ?? Promise.resolve(false);
    removing.current = null;
    setAsking(null);
    // not removed, cancelled or refused: back to where the focus was
    void removed.then((gone) => {
      if (!gone)
        focusLater(alive, () => {
          if (opener?.isConnected) opener.focus();
        });
    });
  };

  const name = schemas.find((e) => e.id === shown?.id)?.name ?? '';
  return (
    <>
      <span ref={anchor} hidden />
      <Dialog
        open={shown !== null}
        onOpenChange={(open) => {
          if (!open) keep();
        }}
        title={t('editor.screen.savedApart.title')}
        description={
          <>
            {t('editor.screen.savedApart.text', { name })}
            {shown?.lacks ? ` ${t('editor.screen.savedApart.noContracts')}` : null}
          </>
        }
        actions={
          <>
            <Button onKeyDown={ignoreRepeat} onClick={(event) => event.detail < 2 && keep()}>
              {t('editor.screen.savedApart.keep')}
            </Button>
            <Button
              variant="danger"
              onKeyDown={ignoreRepeat}
              onClick={(event) => event.detail < 2 && askDelete()}
            >
              {t('editor.left.deleteDiagram')}
            </Button>
          </>
        }
      />
      <DeleteSchemaDialog
        schemas={schemas}
        schema={asking?.open ? (asked ?? null) : null}
        onConfirm={(entry) => confirm(entry.id)}
        onClose={answered}
      />
    </>
  );
}
