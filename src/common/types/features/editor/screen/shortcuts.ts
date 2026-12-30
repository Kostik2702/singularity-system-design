import type { ValueOf } from '@/common/types/shared/value-of';
import type { SHORTCUT_ACTION } from '@/common/constants/features/editor/shortcut-action';

export type ShortcutAction = ValueOf<typeof SHORTCUT_ACTION>;

export type ZoomAction =
  typeof SHORTCUT_ACTION.zoomIn | typeof SHORTCUT_ACTION.zoomOut | typeof SHORTCUT_ACTION.zoomReset;
