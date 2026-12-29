export type LabelledShortcut = 'undo' | 'redo' | 'save';

export interface NavigatorWithBrands extends Navigator {
  userAgentData?: { platform?: string };
}
