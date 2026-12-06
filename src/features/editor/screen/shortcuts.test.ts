import { describe, expect, it } from 'vitest';
import { shortcutFor } from './shortcuts';

function press(init: KeyboardEventInit, target: Element = document.body): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  Object.defineProperty(event, 'target', { value: target });
  return event;
}

const field = (html: string) => {
  const host = document.createElement('div');
  host.innerHTML = html;
  document.body.append(host);
  return host.firstElementChild as Element;
};

describe('shortcutFor', () => {
  it('maps Ctrl and Cmd with Z, Shift+Z and S outside a field', () => {
    expect(shortcutFor(press({ key: 'z', ctrlKey: true }))).toBe('undo');
    expect(shortcutFor(press({ key: 'z', metaKey: true }))).toBe('undo');
    expect(shortcutFor(press({ key: 'Z', ctrlKey: true, shiftKey: true }))).toBe('redo');
    expect(shortcutFor(press({ key: 's', metaKey: true }))).toBe('save');
  });

  it('ignores keys without Ctrl or Cmd, with Alt, and other letters', () => {
    expect(shortcutFor(press({ key: 'z' }))).toBeNull();
    expect(shortcutFor(press({ key: 's' }))).toBeNull();
    expect(shortcutFor(press({ key: 'z', ctrlKey: true, altKey: true }))).toBeNull();
    expect(shortcutFor(press({ key: 'a', ctrlKey: true }))).toBeNull();
    expect(shortcutFor(press({ key: 's', ctrlKey: true, shiftKey: true }))).toBeNull();
  });

  it('reads a layout with other letters by the physical key', () => {
    expect(shortcutFor(press({ key: 'я', code: 'KeyZ', ctrlKey: true }))).toBe('undo');
    expect(shortcutFor(press({ key: 'ы', code: 'KeyS', ctrlKey: true }))).toBe('save');
    expect(shortcutFor(press({ key: 'ф', code: 'KeyA', ctrlKey: true }))).toBeNull();
    // not a letter: the key code of another layout must not trigger it
    expect(shortcutFor(press({ key: ';', code: 'KeyZ', ctrlKey: true }))).toBeNull();
  });

  it.each([
    '<input />',
    '<textarea></textarea>',
    '<select></select>',
    '<div contenteditable="true"><b>x</b></div>',
  ])('leaves undo and redo to a field (%s), save stays the editor’s', (html) => {
    const target = field(html);
    const inner = target.querySelector('b') ?? target;
    expect(shortcutFor(press({ key: 'z', ctrlKey: true }, inner))).toBeNull();
    expect(shortcutFor(press({ key: 'z', ctrlKey: true, shiftKey: true }, inner))).toBeNull();
    expect(shortcutFor(press({ key: 's', ctrlKey: true }, inner))).toBe('save');
  });

  it('does not take contenteditable="false" for a field', () => {
    const target = field('<div contenteditable="false"></div>');
    expect(shortcutFor(press({ key: 'z', ctrlKey: true }, target))).toBe('undo');
  });
});
