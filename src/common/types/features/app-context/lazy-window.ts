import type { ReactNode } from 'react';

export interface LazyWindowProps<M> {
  open: boolean;
  onClose(): void;
  /** The title of the window: the window of the refusal carries it. */
  title: string;
  /** Reads the code. The same function on every render: what came is remembered by it. */
  load(): Promise<M>;
  children(code: M): ReactNode;
}
