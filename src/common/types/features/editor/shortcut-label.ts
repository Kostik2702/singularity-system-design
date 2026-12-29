export type LabelledShortcut = 'undo' | 'redo' | 'save';

export interface NavigatorWithBrands extends Navigator {
  userAgentData?: UserAgentData;
}

export interface UserAgentData {
  platform?: string;
}
