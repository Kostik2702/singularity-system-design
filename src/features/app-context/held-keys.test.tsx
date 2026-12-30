// @vitest-environment jsdom
// SSD-921: the rule of a held key has several holders and covers Enter and space.
import { fireEvent, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useHeldKeyGuard } from './held-keys';

function button() {
  return document.body.appendChild(document.createElement('button'));
}

/** False: the guard refused the repeat. */
function repeat(on: Element, key: string, init: object = {}) {
  return fireEvent.keyDown(on, { key, repeat: true, ...init });
}

function hold() {
  return renderHook(() => useHeldKeyGuard());
}

afterEach(() => {
  fireEvent.keyUp(document.body, { key: 'Enter' });
  fireEvent.keyUp(document.body, { key: ' ' });
  document.body.replaceChildren();
});

describe.each(['Enter', ' '])('held "%s"', (key) => {
  it('repeats on the element of the press, and nowhere else', () => {
    const screen = hold();
    const [pressed, other] = [button(), button()];

    fireEvent.keyDown(pressed, { key });
    expect(repeat(pressed, key)).toBe(true);
    expect(repeat(other, key)).toBe(false);
    expect(repeat(other, key, { isComposing: true })).toBe(true);
    screen.unmount();
  });

  it('one holder that leaves does not switch the rule off for the other', () => {
    const screen = hold();
    const view = hold();

    view.unmount();
    const [pressed, other] = [button(), button()];

    fireEvent.keyDown(pressed, { key });
    fireEvent.keyUp(pressed, { key });
    expect(repeat(other, key)).toBe(false);
    screen.unmount();
  });

  it('the last holder that leaves with the key down keeps the rule until the release', () => {
    const screen = hold();
    const view = hold();
    const pressed = button();

    fireEvent.keyDown(pressed, { key });
    screen.unmount();
    view.unmount();
    const other = button();

    expect(repeat(other, key)).toBe(false);
    fireEvent.keyUp(other, { key });
    expect(repeat(other, key)).toBe(true);
  });
});

it('another key is left alone', () => {
  const screen = hold();

  expect(repeat(button(), 'a')).toBe(true);
  screen.unmount();
});
