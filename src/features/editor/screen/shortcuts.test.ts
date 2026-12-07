import { afterEach, describe, expect, it } from 'vitest';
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

  describe('under an overlay', () => {
    const covers = [
      '<div role="dialog"><button></button></div>',
      '<div aria-modal="true"><button></button></div>',
      '<div aria-hidden="true"></div>',
      '<div inert></div>',
    ];
    const added: Element[] = [];
    afterEach(() => {
      added.splice(0).forEach((element) => element.remove());
    });
    const open = (html: string) => {
      const host = document.createElement('div');
      host.innerHTML = html;
      const element = host.firstElementChild as Element;
      document.body.append(element);
      added.push(element);
      return element;
    };
    const outside = () => {
      const button = document.createElement('button');
      document.body.append(button);
      added.push(button);
      return button;
    };

    it.each(covers)(
      'leaves undo and redo alone wherever the focus is (%s), save stays the editor’s',
      (html) => {
        const cover = open(html);
        const targets = [cover.querySelector('button') ?? cover, document.body, outside()];
        for (const target of targets) {
          expect(shortcutFor(press({ key: 'z', ctrlKey: true }, target))).toBeNull();
          expect(shortcutFor(press({ key: 'z', metaKey: true }, target))).toBeNull();
          expect(
            shortcutFor(press({ key: 'z', ctrlKey: true, shiftKey: true }, target)),
          ).toBeNull();
          expect(shortcutFor(press({ key: 's', ctrlKey: true }, target))).toBe('save');
          expect(shortcutFor(press({ key: 's', metaKey: true }, target))).toBe('save');
        }
      },
    );

    it('keeps undo and redo when the overlay is gone, and for a decorative aria-hidden inside the page', () => {
      const root = open('<div><svg aria-hidden="true"></svg><span role="dialog"></span></div>');
      root.querySelector('[role="dialog"]')?.remove();
      expect(shortcutFor(press({ key: 'z', ctrlKey: true }, outside()))).toBe('undo');
      expect(shortcutFor(press({ key: 'z', ctrlKey: true, shiftKey: true }, outside()))).toBe(
        'redo',
      );
    });
  });
});
