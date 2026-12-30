import type { SHORTCUT_ACTION } from '@/common/constants/features/editor/shortcut-action';

export type LabelledShortcut =
  typeof SHORTCUT_ACTION.undo | typeof SHORTCUT_ACTION.redo | typeof SHORTCUT_ACTION.save;

export interface NavigatorWithBrands extends Navigator {
  userAgentData?: UserAgentData;
}

export interface UserAgentData {
  platform?: string;
}
