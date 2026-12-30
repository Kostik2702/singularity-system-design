import { afterEach, expect, it } from 'vitest';
import { canShowSystemMenu } from './system-menu';

// `jsdom` has no layout: the element at the point and the rectangle of the selected text are set by hand.
afterEach(() => {
  document.getSelection()?.removeAllRanges();
  document.body.replaceChildren();
  Reflect.deleteProperty(document, 'elementFromPoint');
  Reflect.deleteProperty(Range.prototype, 'getClientRects');
});

/** A selected word that lies from 100 to 150 across and from 10 to 30 down. */
function selectedWord(): HTMLElement {
  const word = document.createElement('p');

  word.textContent = 'words';
  document.body.append(word);
  document.getSelection()?.selectAllChildren(word);
  document.elementFromPoint = (x, y) => (x >= 0 && y >= 0 ? word : null);
  Range.prototype.getClientRects = () => [new DOMRect(100, 10, 50, 20)] as unknown as DOMRectList;

  return word;
}

it.each([
  { where: 'on the selected text', x: 120, y: 20, isAllowed: true },
  { where: 'at the same numbers the other way round', x: 20, y: 120, isAllowed: false },
])('the menu $where ($x, $y): allowed $isAllowed', ({ x, y, isAllowed }) => {
  const word = selectedWord();

  expect(canShowSystemMenu(word, x, y)).toBe(isAllowed);
});
