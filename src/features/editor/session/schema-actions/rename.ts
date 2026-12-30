import type { SessionContext } from '@/common/types/features/editor/session/session-context';
import type { SchemaOperationResult } from '@/common/types/features/editor/session/project-session';
import { NOTICE_KIND } from '@/common/constants/features/editor/notice-kind';
import { renameSchema } from '@/storage/projects';
import { bringContracts } from '@/features/editor/session/open-session';
import { attempt, failOperation, inTurn, outcome } from '@/features/editor/session/operations';

export function renameInTurn(
  context: SessionContext,
  id: string,
  name: string,
): Promise<SchemaOperationResult> {
  return inTurn(context, () => rename(context, id, name));
}

async function rename(
  context: SessionContext,
  id: string,
  name: string,
): Promise<SchemaOperationResult> {
  const { storage, queue } = context;

  if (!context.state.isBusy) {
    context.later.waiting = [];
  }

  return outcome(
    await attempt<SchemaOperationResult>(
      context,
      async () => {
        const result = await queue.change(
          (current) => renameSchema({ adapter: storage, project: current }, { schemaId: id, name }),
          (value) => value,
        );

        if (!result.ok) {
          return failOperation(context, NOTICE_KIND.rename, result.error);
        }

        await bringContracts(context, result);

        return { ok: true };
      },
      { postpones: NOTICE_KIND.rename },
    ),
  );
}
