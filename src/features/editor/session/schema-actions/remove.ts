import type { SessionContext } from '@/common/types/features/editor/session/session-context';
import type { SchemaOperationResult } from '@/common/types/features/editor/session/project-session';
import type {
  NeighbourSearch,
  SchemaRemoval,
} from '@/common/types/features/editor/session/schema-removal';
import type { DeleteSchemaOptions, Project } from '@/common/types/storage/projects/project';
import { NOTICE_KIND } from '@/common/constants/features/editor/notice-kind';
import { deleteSchema } from '@/storage/projects';
import { headFor, isAlreadyDeleted } from '@/features/editor/session/awaited-schema';
import { bringContracts, install, open } from '@/features/editor/session/open-session';
import { attempt, failOperation, inTurn, outcome } from '@/features/editor/session/operations';
import { isCountedOpen, setState } from '@/features/editor/session/session-context';

export function removeInTurn(context: SessionContext, id: string): Promise<SchemaOperationResult> {
  const { awaited } = context;

  // The deletion of the open one that waits its turn: the neighbour is on its way already
  if (context.operations.isFollowing && context.state.session?.schemaId === id) {
    headFor(context, () => context.state.session?.schemaId !== id);
  }

  const entry = { id };

  awaited.deleting.add(entry);

  const end = () => {
    awaited.deleting.delete(entry);
  };

  const done = inTurn(context, () => remove(context, id, end));

  void done.then(end, end);

  return done;
}

/** `end` is told before a failure calls the choice off. */
async function remove(
  context: SessionContext,
  id: string,
  end: () => void,
): Promise<SchemaOperationResult> {
  return outcome(
    await attempt<SchemaOperationResult>(
      context,
      () => runRemoval(context, id, end),
      // Deleting the open one takes what is in hand with it: the sheet closes at once
      { isSchemaKept: !isCountedOpen(context, id) },
    ),
  );
}

async function runRemoval(
  context: SessionContext,
  id: string,
  end: () => void,
): Promise<SchemaOperationResult> {
  if (isAlreadyDeleted(context, id)) {
    return { ok: true };
  }

  // The awaited first schema counts as open here and below
  if (isCountedOpen(context, id)) {
    headFor(context, () => context.state.session?.schemaId !== id);
  }

  const removal = beginRemoval(context, id);
  const result = await deleteListed(context, removal);

  if (!result.ok) {
    end();

    return failOperation(context, NOTICE_KIND.delete, result.error);
  }

  noteDeleted(context, id);
  await bringContracts(context, result);

  // The awaited first schema counts as open: its neighbour takes its place
  if (!isCountedOpen(context, id)) {
    return tellKept(context, removal);
  }

  // The next schema that is left, else the nearest previous one; a lost one is passed over
  const { order, left } = searchNeighbours(context, removal);
  let isOpened = false;

  for (const next of order) {
    if (isPassedBy(context, left, next)) {
      continue;
    }

    isOpened = await open(context, { id: next, isQuiet: true });

    // Any other failure is told, and nothing else is tried
    if (isOpened || !context.state.removed.has(next)) {
      break;
    }
  }

  if (!isOpened) {
    install(context, null);
  }

  return tellKept(context, removal);
}

function beginRemoval(context: SessionContext, id: string): SchemaRemoval {
  const before = context.state.project.manifest.schemas;
  const index = before.findIndex((schema) => schema.id === id);

  return { id, before, index, kept: null };
}

function deleteListed(context: SessionContext, removal: SchemaRemoval) {
  const { storage, queue } = context;

  return queue.change(
    (current) =>
      deleteSchema(
        { adapter: storage, project: current },
        removal.id,
        keptOptions(current, removal),
      ),
    (value) => value,
  );
}

/**
 * The name is read from the copy that is deleted from: the list on screen may no longer show it.
 */
function keptOptions(current: Project, removal: SchemaRemoval): DeleteSchemaOptions {
  const entry = current.manifest.schemas.find((schema) => schema.id === removal.id);

  // The storage refuses a schema that this copy does not list, so there is no file to tell of
  if (entry === undefined) {
    return {};
  }

  return {
    onKept: (file) => {
      removal.kept = { kind: NOTICE_KIND.deletedFileKept, name: entry.name, ...file };
    },
  };
}

function noteDeleted(context: SessionContext, id: string): void {
  context.awaited.deleted.add(id);

  // The message about a file kept for this one asks to give it back to a schema that is no more
  if (
    context.state.notice?.kind === NOTICE_KIND.deletedFileKept &&
    context.state.notice.ownerId === id
  ) {
    setState(context, { notice: null });
  }

  // The reversal of a deleted schema matters to nothing
  if (context.state.session?.schemaId === id) {
    context.reversal.drop();
  }
}

// Told last: the refusal of a neighbour, often the owner itself, must not take its place
function tellKept(context: SessionContext, { kept }: SchemaRemoval): SchemaOperationResult {
  if (kept !== null) {
    setState(context, { notice: kept });
  }

  return { ok: true };
}

function searchNeighbours(
  context: SessionContext,
  { before, index }: SchemaRemoval,
): NeighbourSearch {
  const near = [...before.slice(index + 1), ...before.slice(0, index).reverse()];
  const left = new Set(context.state.project.manifest.schemas.map((schema) => schema.id));

  return { order: new Set([...near.map((schema) => schema.id), ...left]), left };
}

function isPassedBy(context: SessionContext, left: Set<string>, id: string): boolean {
  return !left.has(id) || context.state.removed.has(id);
}
