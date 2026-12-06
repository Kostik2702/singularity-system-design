import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { i18n, initI18n, setLanguage } from '../../../i18n';
import { TitleBlock, formatModified } from './title-block';

beforeAll(() => initI18n('en'));
afterEach(async () => {
  cleanup();
  await setLanguage('en');
});

const props = {
  projectName: 'Chat',
  schemaName: 'Overview',
  index: 2,
  total: 3,
  modified: new Date(2026, 11, 6, 12).toISOString(),
};

describe('TitleBlock', () => {
  it('carries data-testid="title-block" and shows project, schema, "N of M" and the date', () => {
    render(<TitleBlock {...props} />);
    const block = screen.getByTestId('title-block');
    expect(block.textContent).toContain('Chat');
    expect(block.textContent).toContain('Overview');
    expect(screen.getByTestId('title-block-sheet').textContent).toBe('2 of 3');
    expect(screen.getByTestId('title-block-modified').textContent).toBe('December 6, 2026');
  });

  it('formats the date for the current interface language', async () => {
    await setLanguage('ru');
    render(<TitleBlock {...props} />);
    expect(screen.getByTestId('title-block-sheet').textContent).toBe('2 из 3');
    expect(screen.getByTestId('title-block-modified').textContent).toBe('6 декабря 2026 г.');
    expect(i18n.language).toBe('ru');
  });

  it('shows a dash instead of throwing on a value that is not a date', () => {
    expect(formatModified('not a date', 'en')).toBe('—');
    render(<TitleBlock {...props} modified="" />);
    expect(screen.getByTestId('title-block-modified').textContent).toBe('—');
  });
});
