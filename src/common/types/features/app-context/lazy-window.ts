import type { ReactNode, Ref, RefObject } from 'react';
import type { LAZY_PHASE } from '@/common/constants/features/lazy-phase';
import type { ValueOf } from '@/common/types/shared/value-of';

export interface LazyWindowProps<M> {
  open: boolean;
  onClose(): void;
  /** The title of the window: the window of the refusal carries it. */
  title: string;
  /** Reads the code. The same function on every render: what came is remembered by it. */
  load(): Promise<M>;
  children(code: M): ReactNode;
}

/** `swap`: the code came after a refusal and the two windows are changing places. */
export type LazyWindowPhase = ValueOf<typeof LAZY_PHASE>;

/** What a reading of the code has to show. */
export type LazyWindowAnswer =
  typeof LAZY_PHASE.failed | typeof LAZY_PHASE.swap | typeof LAZY_PHASE.ready;

/** One reading of the code of a window, and what its answer acts on. */
export interface WindowCodeRead<M> {
  load(): Promise<M>;
  /** The phase the reading began in. */
  readonly phase: LazyWindowPhase;
  setPhase(next: LazyWindowPhase): void;
  readonly layer: RefObject<HTMLDivElement | null>;
  readonly retry: RefObject<HTMLButtonElement | null>;
  readonly close: RefObject<() => void>;
}

export interface PendingLayerProps {
  ref: Ref<HTMLDivElement>;
  label: string;
}

export interface FailedWindowProps {
  title: string;
  phase: LazyWindowPhase;
  retryRef: Ref<HTMLButtonElement>;
  onRetry(): void;
  onDismiss(): void;
}
