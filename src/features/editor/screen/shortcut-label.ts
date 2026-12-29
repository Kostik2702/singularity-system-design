import type {
  NavigatorWithBrands,
  LabelledShortcut,
} from '../../../common/types/features/editor/shortcut-label';

/** The keyboard layout of the labels of the shortcuts. */
const SHORTCUT_PLATFORM = {
  other: 'other',
  apple: 'apple',
} as const;

/**
 * The one place that asks the browser what it runs on; read at every call, so a test can swap it.
 * `userAgentData` is not everywhere yet, `navigator.platform` is the older way to say the same.
 */
export function isApplePlatform(): boolean {
  const nav: NavigatorWithBrands = navigator;
  const platform = nav.userAgentData?.platform ?? nav.platform;

  return /mac|iphone|ipad|ipod/i.test(platform);
}

const LABELS = {
  undo: { apple: '⌘Z', other: 'Ctrl+Z' },
  redo: { apple: '⇧⌘Z', other: 'Ctrl+Y' },
  save: { apple: '⌘S', other: 'Ctrl+S' },
} as const;

/** What a key combination is called in a tooltip on this platform: "Ctrl+Z", "⌘Z". */
export function shortcutLabel(action: LabelledShortcut): string {
  return LABELS[action][isApplePlatform() ? SHORTCUT_PLATFORM.apple : SHORTCUT_PLATFORM.other];
}

/** "Отменить (Ctrl+Z)": the text of a button with its combination. */
export function withShortcut(text: string, action: LabelledShortcut): string {
  return `${text} (${shortcutLabel(action)})`;
}

const ARIA = {
  undo: { apple: 'Meta+Z', other: 'Control+Z' },
  redo: { apple: 'Meta+Shift+Z Control+Y', other: 'Control+Y Control+Shift+Z' },
  save: { apple: 'Meta+S', other: 'Control+S' },
} as const;

/** The `aria-keyshortcuts` value: every combination that does the action on this platform. */
export function ariaKeyShortcuts(action: LabelledShortcut): string {
  return ARIA[action][isApplePlatform() ? SHORTCUT_PLATFORM.apple : SHORTCUT_PLATFORM.other];
}
