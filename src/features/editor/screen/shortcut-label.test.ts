import { afterEach, describe, expect, it } from 'vitest';
import { ariaKeyShortcuts, isApplePlatform, shortcutLabel, withShortcut } from './shortcut-label';

/** The platform the way the browser reports it; `userAgentData` is not in every engine. */
function platform(name: string, userAgentData?: { platform: string }) {
  Object.defineProperty(navigator, 'platform', { value: name, configurable: true });
  Object.defineProperty(navigator, 'userAgentData', { value: userAgentData, configurable: true });
}

afterEach(() => {
  // own properties shadow the engine's; removing them brings the real ones back
  Reflect.deleteProperty(navigator, 'platform');
  Reflect.deleteProperty(navigator, 'userAgentData');
});

describe('isApplePlatform', () => {
  it.each(['MacIntel', 'iPhone', 'iPad', 'iPod'])('%s is Apple', (name) => {
    platform(name);
    expect(isApplePlatform()).toBe(true);
  });

  it.each(['Win32', 'Linux x86_64', 'Android', ''])('%j is not Apple', (name) => {
    platform(name);
    expect(isApplePlatform()).toBe(false);
  });

  it('takes userAgentData.platform before navigator.platform', () => {
    platform('Win32', { platform: 'macOS' });
    expect(isApplePlatform()).toBe(true);
    platform('MacIntel', { platform: 'Windows' });
    expect(isApplePlatform()).toBe(false);
  });
});

describe('shortcutLabel', () => {
  it('names the Ctrl keys outside Apple', () => {
    platform('Win32');
    expect(shortcutLabel('undo')).toBe('Ctrl+Z');
    expect(shortcutLabel('redo')).toBe('Ctrl+Y');
    expect(shortcutLabel('save')).toBe('Ctrl+S');
  });

  it('names the Cmd keys on Apple', () => {
    platform('MacIntel');
    expect(shortcutLabel('undo')).toBe('⌘Z');
    expect(shortcutLabel('redo')).toBe('⇧⌘Z');
    expect(shortcutLabel('save')).toBe('⌘S');
  });
});

describe('withShortcut', () => {
  it('puts the label in brackets after the text', () => {
    platform('Linux x86_64');
    expect(withShortcut('Отменить', 'undo')).toBe('Отменить (Ctrl+Z)');
    platform('MacIntel');
    expect(withShortcut('Отменить', 'undo')).toBe('Отменить (⌘Z)');
  });
});

describe('ariaKeyShortcuts', () => {
  it('lists every key that does the action on the platform, in the ARIA notation', () => {
    platform('Win32');
    expect(ariaKeyShortcuts('undo')).toBe('Control+Z');
    expect(ariaKeyShortcuts('redo')).toBe('Control+Y Control+Shift+Z');
    expect(ariaKeyShortcuts('save')).toBe('Control+S');
    platform('MacIntel');
    expect(ariaKeyShortcuts('undo')).toBe('Meta+Z');
    expect(ariaKeyShortcuts('redo')).toBe('Meta+Shift+Z Control+Y');
    expect(ariaKeyShortcuts('save')).toBe('Meta+S');
  });
});
