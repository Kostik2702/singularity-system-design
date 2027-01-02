import type { SessionContext } from '@/common/types/features/editor/session/session-context';
import type { SessionOrigin } from '@/common/types/features/editor/session/schema-opening';
import type { SheetMemory } from '@/common/types/features/editor/session/sheet-memory';
import type { Session } from '@/common/types/features/editor/session/project-session';
import type { AsideCopy } from '@/common/types/features/editor/session-contracts/session-contracts';
import type {
  ContractsAsideNotice,
  ContractsStartedOverNotice,
  EditorNotice,
  UnsavedNotice,
} from '@/common/types/features/editor/screen/screen-notices';
import type { WindowOnlyPart } from '@/common/types/editor/window-only-part';
import type { Persistence } from '@/common/types/editor/persistence';
import type { EditorStore } from '@/common/types/editor/store';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { ValueOf } from '@/common/types/shared/value-of';
import { SCHEMA_COMMAND } from '@/common/constants/editor/schema-command';
import { NOTICE_KIND } from '@/common/constants/features/editor/notice-kind';
import { CONTRACTS_ASIDE_CAUSE } from '@/common/constants/features/editor/contracts-aside-cause';
import { PERSISTENCE_STATUS } from '@/common/constants/editor/persistence-status';
import { createEditorStore, createPersistence } from '@/editor';
import { createLazySessionContracts } from '@/features/editor/screen/lazy-session-contracts';
import { isLostBarShown } from '@/features/editor/session/lost-schemas';
import { trackReversal } from '@/features/editor/session/pending-reversal';
import { writeSchema } from '@/features/editor/session/schema-write';
import { setState } from '@/features/editor/session/session-context';

/**
 * A key of the sheet sends these although the sheet is inert: React Flow listens on the document.
 */
const REMOVALS: ReadonlySet<string> = new Set([
  SCHEMA_COMMAND.removeNodes,
  SCHEMA_COMMAND.removeEdges,
  SCHEMA_COMMAND.removeSelection,
]);

export function makeSession(
  context: SessionContext,
  schema: SchemaFile,
  { opened, sheet }: SessionOrigin = {},
): Session {
  const { storage, queue, sessions } = context;
  const store = freezable(context, createEditorStore(schema));

  sessions.keyCounter += 1;
  const key = sessions.keyCounter;
  const memory: SheetMemory = { known: sheet ?? { confirmed: null, attempted: null } };
  // `persistence` needs the contracts write, and the contracts need `persistence.hasSettledContracts`
  // (read at a `leave`, long after `persistence` is made)
  const parts = createLazySessionContracts({
    storage,
    queue,
    store,
    schemaId: schema.id,
    hasSettledContracts: () => persistence.hasSettledContracts(),
    isCurrent: () => context.state.session?.key === key,
    onAside: (copy, cause) => setState(context, { notice: asideNotice(copy, cause) }),
  });
  const persistence = createPersistence({
    store,
    saveSchema: (written, shouldWriteOnlyMissing) =>
      writeSchema(context, { schema: written, memory, shouldWriteOnlyMissing }),
    saveContracts: parts.write,
    isAutosaveOn: () => !sessions.discarded.has(key) && context.callbacks.isAutosaveOn(),
    // "Save" of the header and of the keys is the button of the bar while nothing is edited
    isGone: () => {
      const isByBar = isBarSave(context, store);

      if (isByBar) {
        context.lost.savingId = schema.id;
      }

      return isByBar;
    },
  });

  // The "unsaved" notice holds only while something is unsaved. Follows the state, not the end of a
  // write: an undo to what is written writes nothing. `dispose` drops the listener.
  persistence.subscribe(() => dropUnsavedNotice(context, persistence));
  // Not `subscribe`: a refused write after a refused one leaves the status as it was
  persistence.onSaveEnd(() => retellUnsavedNotice(context, { key, persistence }));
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
  { path, hasDropped, other, isChanged, hasRepeatedKey }: AsideCopy,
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

  if (hasDropped) {
    aside.hasDropped = hasDropped;
  }

  if (other) {
    aside.other = other;
  }

  if (isChanged) {
    aside.isChanged = isChanged;
  }

  if (hasRepeatedKey) {
    aside.hasRepeatedKey = hasRepeatedKey;
  }

  return aside;
}

function isBarSave(context: SessionContext, store: EditorStore): boolean {
  const { hasUnsavedSchema, hasUnsavedContracts } = store.getState();

  if (hasUnsavedSchema || hasUnsavedContracts) {
    return false;
  }

  return isLostBarShown(context.state, { isAutosaveOn: context.callbacks.isAutosaveOn() });
}

function dropUnsavedNotice(context: SessionContext, persistence: Persistence): void {
  if (
    persistence.status === PERSISTENCE_STATUS.saved &&
    context.state.notice?.kind === NOTICE_KIND.unsaved
  ) {
    setState(context, { notice: null });
  }
}

export function unsavedNoticeOf(windowOnlyPart: WindowOnlyPart | null | undefined): UnsavedNotice {
  const notice: UnsavedNotice = { kind: NOTICE_KIND.unsaved };

  if (windowOnlyPart) {
    notice.windowOnlyPart = windowOnlyPart;
  }

  return notice;
}

// A closed notice is not brought back, and another message is not replaced
function retellUnsavedNotice(
  context: SessionContext,
  { key, persistence }: Pick<Session, 'key' | 'persistence'>,
): void {
  const { notice, session } = context.state;

  if (session?.key !== key || notice?.kind !== NOTICE_KIND.unsaved) {
    return;
  }

  const retold = unsavedNoticeOf(persistence.windowOnlyPart);

  if (persistence.hasUnsavedChanges() && retold.windowOnlyPart !== notice.windowOnlyPart) {
    setState(context, { notice: retold });
  }
}

/**
 * The one place where commands enter the document: every handle, the palette and the keys go
 * through these three.
 */
function freezable(context: SessionContext, store: EditorStore): EditorStore {
  const { sessions } = context;
  const { dispatch, undo, redo } = store.getState();

  store.setState({
    // `ok`: a refusal would put a notice on a screen that is going away
    dispatch: (command, options) =>
      sessions.isFrozen || isRemovalWhileDeparting(context, command.type)
        ? { ok: true }
        : dispatch(command, options),
    undo: () => {
      if (!sessions.isFrozen) {
        undo();
      }
    },
    redo: () => {
      if (!sessions.isFrozen) {
        redo();
      }
    },
  });

  return store;
}

/**
 * A key of the sheet removes while a way out is under way and the sheet is shown as unavailable.
 */
function isRemovalWhileDeparting(context: SessionContext, type: string): boolean {
  return context.sessions.isDeparting && !context.state.isUnlocked && REMOVALS.has(type);
}
