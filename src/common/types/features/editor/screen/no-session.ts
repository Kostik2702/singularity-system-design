import type { ValueOf } from '@/common/types/shared/value-of';
import type { NO_SESSION_KIND } from '@/common/constants/features/editor/no-session-kind';
import type { NO_SESSION_TARGET } from '@/common/constants/features/editor/no-session-target';

export type NoSessionKind = ValueOf<typeof NO_SESSION_KIND>;

export interface NoSessionProps {
  kind: NoSessionKind;
  /** What `loading` waits for: the project read from the disk, or a schema inside the open project. */
  target?: ValueOf<typeof NO_SESSION_TARGET>;
  /** Only the `empty` kind has the button. */
  onCreateFirst?: () => void;
  onBack(): void;
}
