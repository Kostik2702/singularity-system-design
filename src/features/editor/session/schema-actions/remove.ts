import type { SessionContext } from '../../../../common/types/features/editor/session-context';
import type { SchemaOperationResult } from '../../../../common/types/features/editor/project-session';
import type {
  NeighbourSearch,
  SchemaRemoval,
} from '../../../../common/types/features/editor/schema-removal';
import type { ProjectSchemaEntry } from '../../../../common/types/model/schema/project-file';
import { NOTICE_KIND } from '../../../../common/constants/features/notice-kind';
import { deleteSchema } from '../../../../storage/projects';
import { headFor, isAlreadyDeleted } from '../awaited-schema';
import { bringContracts, install, open } from '../open-session';
import { attempt, failOperation, inTurn, outcome } from '../operations';
import { isCountedOpen, setState } from '../session-context';

export function removeInTurn(context: SessionContext, id: string): Promise<SchemaOperationResult> {
  const { awaited } = context;

  // the deletion of the open one that waits its turn: the neighbour is on its way already
  if (context.operations.following && context.state.session?.schemaId === id) {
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

/** `end`: this deletion is over; told before its failure calls the choice off. */
async function remove(
  context: SessionContext,
  id: string,
  end: () => void,
): Promise<SchemaOperationResult> {
  return outcome(
    await attempt<SchemaOperationResult>(
      context,
      () => runRemoval(context, id, end),
      // deleting the open one takes what is in hand with it: the sheet closes at once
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

  // the awaited first schema counts as open here and below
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

  // the awaited first schema counts as open: its neighbour takes its place
  if (!isCountedOpen(context, id)) {
    return tellKept(context, removal);
  }

  // the next schema that is left, else the nearest previous one; a lost one is passed over (FR-14)
  const { order, left } = searchNeighbours(context, removal);
  let isOpened = false;

  for (const next of order) {
    if (isPassedBy(context, left, next)) {
      continue;
    }

    isOpened = await open(context, { id: next, isQuiet: true });

    // any other failure is told, and nothing else is tried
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

  return { id, before, index, deleted: before[index], kept: null };
}

function deleteListed(context: SessionContext, removal: SchemaRemoval) {
  const { storage, queue } = context;

  return queue.change(
    (current) =>
      deleteSchema(storage, current, removal.id, {
        onKept: (file) => {
          const name = listedName(removal.deleted);

          removal.kept = { kind: NOTICE_KIND.deletedFileKept, name, ...file };
        },
      }),
    (value) => value,
  );
}

/** A schema that the list did not show has no name to tell: the deletion fails rather than guess one. */
function listedName(entry: ProjectSchemaEntry | undefined): string {
  if (entry === undefined) {
    // the words of a read of `name` from a missing entry: the failure stays the one it was
    throw new TypeError("Cannot read properties of undefined (reading 'name')");
  }

  return entry.name;
}

/** What goes with a deleted schema at once. */
function noteDeleted(context: SessionContext, id: string): void {
  context.awaited.deleted.add(id);

  // the message about a file kept for this one asks to give it back to a schema that is no more (G-16)
  if (
    context.state.notice?.kind === NOTICE_KIND.deletedFileKept &&
    context.state.notice.ownerId === id
  ) {
    setState(context, { notice: null });
  }

  // the reversal of a deleted schema matters to nothing
  if (context.state.session?.schemaId === id) {
    context.reversal.drop();
  }
}

// told last: the refusal of a neighbour, often the owner itself, must not take its place (G-10)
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
