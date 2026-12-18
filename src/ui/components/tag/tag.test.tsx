import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Tag, type TagTone } from './tag';

afterEach(cleanup);

const tones: TagTone[] = ['neutral', 'success', 'danger', 'accent', 'warning'];

describe('Tag', () => {
  it('рисует текст внутри span и по умолчанию нейтральный', () => {
    render(<Tag>POST</Tag>);
    const tag = screen.getByText('POST');
    expect(tag.tagName).toBe('SPAN');
    expect(tag.getAttribute('data-tone')).toBe('neutral');
    expect(tag.className).toContain('text-muted');
  });

  it.each(tones.filter((t) => t !== 'neutral'))('тон %s красит текст токеном тона', (tone) => {
    render(<Tag tone={tone}>x</Tag>);
    const tag = screen.getByText('x');
    expect(tag.className).toContain(`text-${tone}`);
    expect(tag.className).toContain(`border-${tone}/45`);
  });

  it('не интерактивна, лишние атрибуты и класс доходят до span', () => {
    render(
      <Tag className="extra" title="код" data-x="1">
        200
      </Tag>,
    );
    const tag = screen.getByText('200');
    expect(tag.className).toContain('extra');
    expect(tag.getAttribute('title')).toBe('код');
    expect(tag.getAttribute('data-x')).toBe('1');
    expect(tag.getAttribute('tabindex')).toBeNull();
    expect(tag.getAttribute('role')).toBeNull();
  });
});
