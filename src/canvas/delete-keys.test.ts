import { afterEach, describe, expect, it } from 'vitest';
import { isOverlayOpen } from './delete-keys';

const added: Element[] = [];
afterEach(() => {
  added.splice(0).forEach((element) => element.remove());
});
function add(html: string): void {
  const host = document.createElement('div');
  host.innerHTML = html;
  const element = host.firstElementChild as Element;
  document.body.append(element);
  added.push(element);
}

describe('isOverlayOpen', () => {
  it('is false on a plain page', () => {
    add('<div><button></button></div>');
    expect(isOverlayOpen()).toBe(false);
  });

  it.each([
    '<div role="dialog"></div>',
    '<div aria-modal="true"></div>',
    '<div aria-hidden="true"></div>',
    '<div inert></div>',
  ])('is true for %s', (html) => {
    add(html);
    expect(isOverlayOpen()).toBe(true);
  });

  it('is false for aria-modal="false", and for a decorative aria-hidden inside the page', () => {
    add('<div aria-modal="false"></div>');
    add('<div><svg aria-hidden="true"></svg></div>');
    expect(isOverlayOpen()).toBe(false);
  });
});
