import type { ReactNode, Ref, RefObject } from 'react';
import type { LAZY_PHASE } from '@/common/constants/features/lazy-phase';
import type { ValueOf } from '@/common/types/shared/value-of';

export interface LazyWindowProps<Module> {
  open: boolean;
  onClose(): void;
  /** The window of a failed load carries it too. */
  title: string;
  /** Pass the same function on every render: the loaded code is remembered by it. */
  load(): Promise<Module>;
  children(code: Module): ReactNode;
}

/** `swap`: the code came after a refusal and the two windows are changing places. */
export type LazyWindowPhase = ValueOf<typeof LAZY_PHASE>;

export type LazyWindowAnswer =
  typeof LAZY_PHASE.failed | typeof LAZY_PHASE.swap | typeof LAZY_PHASE.ready;

export interface WindowCodeRead<Module> {
  load(): Promise<Module>;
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
