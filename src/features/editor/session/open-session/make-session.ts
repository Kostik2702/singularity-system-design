import type { SessionContext } from '../../../../common/types/features/editor/session-context';
import type { Session } from '../../../../common/types/features/editor/project-session';
import type { AsideCopy } from '../../../../common/types/features/editor/session-contracts';
import type {
  ContractsAsideNotice,
  ContractsStartedOverNotice,
  EditorNotice,
} from '../../../../common/types/features/editor/screen-notices';
import type { Persistence } from '../../../../common/types/editor/persistence';
import type { EditorStore } from '../../../../common/types/editor/store';
import type { SchemaFile } from '../../../../common/types/model/schema/schema';
import type { ValueOf } from '../../../../common/types/shared/value-of';
import { SCHEMA_COMMAND } from '../../../../common/constants/editor/schema-command';
import { NOTICE_KIND } from '../../../../common/constants/features/notice-kind';
import { CONTRACTS_ASIDE_CAUSE } from '../../../../common/constants/features/contracts-aside-cause';
import { PERSISTENCE_STATUS } from '../../../../common/constants/editor/persistence-status';
import { createEditorStore, createPersistence } from '../../../../editor';
import { createLazySessionContracts } from '../../screen/lazy-session-contracts';
import { barStands } from '../lost-schemas';
import { trackReversal } from '../pending-reversal';
import { writeSchema } from '../schema-write';
import { setState } from '../session-context';

/** The commands a key of the sheet sends although the sheet is inert: React Flow listens on the document. */
const REMOVALS: ReadonlySet<string> = new Set([
  SCHEMA_COMMAND.removeNodes,
  SCHEMA_COMMAND.removeEdges,
  SCHEMA_COMMAND.removeSelection,
]);

export function makeSession(
  context: SessionContext,
  schema: SchemaFile,
  opened?: Session['opened'],
): Session {
  const { storage, queue, sessions } = context;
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
    onAside: (copy, cause) => setState(context, { notice: asideNotice(copy, cause) }),
  });
  const persistence = createPersistence({
    store,
    saveSchema: (written, onlyGone) => writeSchema(context, written, onlyGone),
    saveContracts: parts.write,
    getAutosave: () => !sessions.discarded.has(key) && context.callbacks.getAutosave(),
    // "Save" of the header and of the keys is the button of the bar while nothing is edited (G-45)
    gone: () => isBarSave(context, store, schema.id),
  });

  // The notice "unsaved" holds only while something is unsaved (SSD-903). The state is followed, not the end of a
  // write: an undo down to what is written writes nothing. `dispose` of the persistence drops the listener.
  persistence.subscribe(() => dropUnsavedNotice(context, persistence));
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

function asideNotice(
  { path, dropped, other }: AsideCopy,
  cause: ValueOf<typeof CONTRACTS_ASIDE_CAUSE>,
): EditorNotice {
  if (cause === CONTRACTS_ASIDE_CAUSE.startedOver) {
    const startedOver: ContractsStartedOverNotice = {
      kind: NOTICE_KIND.contractsStartedOver,
      path,
    };

    if (typeof other === 'object') {
      startedOver.other = other;
    }

    return startedOver;
  }

  const aside: ContractsAsideNotice = { kind: NOTICE_KIND.contractsAside, path };

  if (dropped) {
    aside.dropped = dropped;
  }

  if (other) {
    aside.other = other;
  }

  return aside;
}

/** True: this save is the button of the bar of a lost schema, and it is noted as such. */
function isBarSave(context: SessionContext, store: EditorStore, schemaId: string): boolean {
  const { schemaDirty, contractsDirty } = store.getState();

  if (schemaDirty || contractsDirty || !barStands(context.state, context.callbacks.getAutosave())) {
    return false;
  }

  context.lost.savingId = schemaId;

  return true;
}

function dropUnsavedNotice(context: SessionContext, persistence: Persistence): void {
  if (
    persistence.status === PERSISTENCE_STATUS.saved &&
    context.state.notice?.kind === NOTICE_KIND.unsaved
  ) {
    setState(context, { notice: null });
  }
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
