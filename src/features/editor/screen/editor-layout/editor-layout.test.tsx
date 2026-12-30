import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { EditorFrame } from './editor-frame';
import { EditorLayout } from './editor-layout';

afterEach(cleanup);

function isBefore(first: Element, second: Element): boolean {
  return Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
}

describe('EditorLayout inside EditorFrame', () => {
  it('puts the top bar above the sheet and the bottom strip below it', async () => {
    render(
      <EditorFrame left={null}>
        <EditorLayout top={<span>top bar</span>} center="sheet" bottom={<span>strip</span>} />
      </EditorFrame>,
    );

    const sheet = await screen.findByRole('main');

    expect(isBefore(screen.getByText('top bar'), sheet)).toBe(true);
    expect(isBefore(sheet, screen.getByText('strip'))).toBe(true);
  });
});
