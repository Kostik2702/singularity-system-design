import type { SessionContext } from '../../../common/types/features/editor/session-context';
import type { Session } from '../../../common/types/features/editor/project-session';
import type { EditorStore } from '../../../common/types/editor/store';
import type { SchemaFile } from '../../../common/types/model/schema/schema';
import type { ProjectResult } from '../../../common/types/storage/project';
import { SCHEMA_COMMAND } from '../../../common/constants/editor/schema-command';
import { NOTICE_KIND } from '../../../common/constants/features/notice-kind';
import { CONTRACTS_ASIDE_CAUSE } from '../../../common/constants/features/contracts-aside-cause';
import { PERSISTENCE_STATUS } from '../../../common/constants/editor/persistence-status';
import { createEditorStore, createPersistence } from '../../../editor';
import { dropNoteEdges } from '../../../model';
import { loadSchema } from '../../../storage/projects';
import { createLazySessionContracts } from '../screen/lazy-session-contracts';
import { barStands, learn } from './lost-schemas';
import { trackReversal } from './pending-reversal';
import { pointer, pointerReleased } from './pointer';
import { writeSchema } from './schema-write';
import { setState } from './session-context';

/** The commands a key of the sheet sends although the sheet is inert: React Flow listens on the document. */
const REMOVALS: ReadonlySet<string> = new Set([
  SCHEMA_COMMAND.removeNodes,
  SCHEMA_COMMAND.removeEdges,
  SCHEMA_COMMAND.removeSelection,
]);

export function openFirst(context: SessionContext): void {
  const { firstId } = context;

  if (firstId === undefined) {
    return;
  }

  // a failed read ends the wait here; an opened schema has ended it in `install`
  void open(context, firstId, true).then(() => setState(context, { loading: false }));
}

/**
 * `first`: the read of the first schema by `start`, which yields to what the user did meanwhile. `quiet`: a schema
 * found to be removed from the project is passed over without a notice (FR-14). `ready`: asked once the schema is
 * read, right before it replaces the open one; false keeps that one.
 */
export async function open(
  context: SessionContext,
  id: string,
  first = false,
  quiet = false,
  ready?: () => Promise<boolean>,
): Promise<boolean> {
  const { queue, operations, firstHold, sessions } = context;
  const result = await loadSchema(context.storage, queue.project(), id);

  if (!result.ok) {
    learn(context, result, false);
  }

  if (first) {
    // after the running operation and the way out postponed behind it (SSD-382: not under a pressed pointer),
    // and after whoever holds it back (not in `operations.running`: a way out and `flush` do not wait for a field).
    // A failed read rebuilds nothing: it is told without that last wait.
    let waited: Promise<unknown>;
    let freed: Promise<void> | null;

    do {
      waited = operations.running;
      await waited;
      freed = result.ok ? firstHold.unheld : null;

      if (freed !== null) {
        await freed;
      }
    } while (operations.running !== waited || (result.ok && firstHold.unheld !== freed));

    if (!context.state.loading || sessions.departed) {
      return false;
    }
  }

  if (!result.ok) {
    if (quiet && result.error.removed) {
      return false;
    }

    // the notice of a failed action of the user stays in front of them
    if (first && context.state.notice !== null) {
      return false;
    }

    const name = queue.project().manifest.schemas.find((e) => e.id === id)?.name ?? id;

    setState(context, { notice: { kind: NOTICE_KIND.load, name, error: result.error } });

    return false;
  }

  // An old file edited by hand may hold an edge at a note. The cleaned schema is the opened state, not
  // an edit: no history entry, no dirty flag; the file is rewritten by the next ordinary save.
  const { schema, removed } = dropNoteEdges(result.value);
  const orphanLayout = result.orphanLayout ?? 0;
  // the header is built anew with the next schema: not under a button pressed there, or its click is lost
  const headerPressed = () =>
    !first && pointer.pressed && pointer.target?.closest?.('[data-top-bar]');

  do {
    if (headerPressed()) {
      await pointerReleased(true);
    }

    // after that wait: the click of the press may have asked for a save
    if (ready !== undefined && !(await ready())) {
      return false;
    }
  } while (headerPressed());

  install(context, makeSession(context, schema, { noteEdgesDropped: removed, orphanLayout }));

  return true;
}

export function makeSession(
  context: SessionContext,
  schema: SchemaFile,
  opened?: Session['opened'],
): Session {
  const { storage, queue, sessions, lost } = context;
  const store = freezable(context, createEditorStore(schema));

  sessions.keyCounter += 1;
  const key = sessions.keyCounter;
  // `persistence` needs the write of the contracts, and the contracts need `persistence.contractsSettled`
  // (read at the time of a `leave`, long after `persistence` is made)
  const parts = createLazySessionContracts({
    storage,
    queue,
    store,
    schemaId: schema.id,
    contractsSettled: () => persistence.contractsSettled(),
    isCurrent: () => context.state.session?.key === key,
    onAside: ({ path, dropped, other }, cause) =>
      setState(context, {
        notice:
          cause === CONTRACTS_ASIDE_CAUSE.startedOver
            ? {
                kind: NOTICE_KIND.contractsStartedOver,
                path,
                ...(typeof other === 'object' && { other }),
              }
            : {
                kind: NOTICE_KIND.contractsAside,
                path,
                ...(dropped && { dropped }),
                ...(other && { other }),
              },
      }),
  });
  const persistence = createPersistence({
    store,
    saveSchema: (written, onlyGone) => writeSchema(context, written, onlyGone),
    saveContracts: parts.write,
    getAutosave: () => !sessions.discarded.has(key) && context.callbacks.getAutosave(),
    // "Save" of the header and of the keys is the button of the bar while nothing is edited (G-45)
    gone: () => {
      const { schemaDirty, contractsDirty } = store.getState();

      if (
        schemaDirty ||
        contractsDirty ||
        !barStands(context.state, context.callbacks.getAutosave())
      ) {
        return false;
      }

      lost.savingId = schema.id;

      return true;
    },
  });

  // The notice "unsaved" holds only while something is unsaved (SSD-903). The state is followed, not the end of a
  // write: an undo down to what is written writes nothing. `dispose` of the persistence drops the listener.
  persistence.subscribe(() => {
    if (
      persistence.status === PERSISTENCE_STATUS.saved &&
      context.state.notice?.kind === NOTICE_KIND.unsaved
    ) {
      setState(context, { notice: null });
    }
  });
  const { contracts } = parts;

  return {
    key,
    schemaId: schema.id,
    store,
    persistence,
    contracts,
    trackReversal: (ended) => trackReversal(context, ended),
    opened,
  };
}

export function install(context: SessionContext, next: Session | null): void {
  context.state.session?.persistence.dispose();
  // one patch: an opened schema (or none left after a delete) ends the wait for the first one for good.
  // What a reversal said is about the schema left behind: not shown over another one.
  const notice = context.state.notice === context.reversal.notice ? null : context.state.notice;

  setState(context, { session: next, loading: false, notice });
}

/**
 * A create, rename or remove wrote `project.json` and may have brought the record of the open schema back: its loaded
 * contracts go beside it at once (FR-25, G-41). False: they are still not written, or the schema waits for a write.
 */
export async function bringContracts(
  context: SessionContext,
  result: ProjectResult<unknown>,
): Promise<boolean> {
  const current = context.state.session;

  if (!result.ok || current === null || !result.restored?.includes(current.schemaId)) {
    return true;
  }

  return context.sessions.discarded.has(current.key) || current.persistence.bringContracts();
}

/**
 * A save asked for while the next schema was made or read (Ctrl+S on a lost one) ends before the open one is
 * closed. False: it was refused, and what it did not write is only in memory (SSD-946). After "Don't save"
 * (`discard`) its error holds nothing.
 */
export async function saveEnded(context: SessionContext, discard: boolean): Promise<boolean> {
  const persistence = context.state.session?.persistence;
  const underWay = persistence?.underWay() ?? null;

  if (underWay !== null) {
    await underWay;
  }

  return discard || (persistence?.lastError ?? null) === null;
}

/** The one place where commands enter the document: every handle, the palette and the keys go through these three. */
function freezable(context: SessionContext, store: EditorStore): EditorStore {
  const { sessions } = context;
  const { dispatch, undo, redo } = store.getState();

  store.setState({
    // `ok`: a refusal would put a notice on a screen that is going away
    dispatch: (command, options) =>
      sessions.frozen || isRemovalWhileDeparting(context, command.type)
        ? { ok: true }
        : dispatch(command, options),
    undo: () => {
      if (!sessions.frozen) {
        undo();
      }
    },
    redo: () => {
      if (!sessions.frozen) {
        redo();
      }
    },
  });

  return store;
}

/** A key of the sheet removes while a way out is under way and the sheet is shown as unavailable. */
function isRemovalWhileDeparting(context: SessionContext, type: string): boolean {
  return context.sessions.departing && !context.state.unlocked && REMOVALS.has(type);
}
