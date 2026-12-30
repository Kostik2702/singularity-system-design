import type { SessionContext } from '@/common/types/features/editor/session/session-context';
import type { LaterNode } from '@/common/types/features/editor/session/project-session';
import { hasWorked } from './session-context';

export function canTakeLater(context: SessionContext): boolean {
  return context.state.isBusy && context.later.canTakeNodes && !hasWorked(context);
}

export function addLater(context: SessionContext, node: LaterNode): boolean {
  if (!canTakeLater(context)) {
    return false;
  }

  context.later.waiting.push(node);

  return true;
}

export function hand(context: SessionContext): void {
  const { session } = context.state;

  if (session !== null) {
    context.later.handed = { key: session.key, nodes: context.later.waiting.splice(0) };
  }
}

export function takeLater(context: SessionContext, key: number): LaterNode[] | null {
  const { handed } = context.later;

  if (handed?.key !== key) {
    return null;
  }

  const { nodes } = handed;

  context.later.handed = null;

  return nodes;
}
