import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@/common/types/storage/projects/project';
import { initI18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject } from '@/storage/projects';
import { ProjectRow } from './project-row';
import { nameKey } from './same-names';

beforeEach(() => initI18n('en'));
afterEach(cleanup);

async function seededProject(): Promise<Project> {
  const clock = { now: () => new Date('2026-03-05T12:00:00Z') };
  const created = await createProject(
    new MemoryStorage(),
    { root: '/projects', name: 'Row' },
    clock,
  );

  if (!created.ok) {
    throw new Error('seed failed');
  }

  return created.value;
}

async function renderRow(updatedAt: string) {
  const { dir, manifest } = await seededProject();

  render(
    <ProjectRow
      listing={{ dir, manifest: { ...manifest, updatedAt } }}
      repeated={new Set()}
      onOpen={vi.fn()}
    />,
  );

  return screen.getByTestId('project-row').textContent ?? '';
}

describe('ProjectRow: modification date', () => {
  it('shows the raw string when updatedAt is not a date', async () => {
    const text = await renderRow('not-a-date');

    expect(text).toContain('modified not-a-date');
    expect(text).not.toContain('—');
  });

  it('formats a valid date in the current language', async () => {
    expect(await renderRow('2026-03-05T12:00:00.000Z')).toContain('modified Mar 5, 2026');
  });
});

describe('ProjectRow: broken project', () => {
  const dir = '/projects/broken';
  const path = '/projects/broken/project.json';

  function renderBroken(code: 'corrupt' | 'newer_version' | 'io') {
    render(
      <ProjectRow listing={{ dir, error: { code, path } }} repeated={new Set()} onOpen={vi.fn()} />,
    );

    return screen.getByTestId('project-row');
  }

  it.each([
    ['corrupt', 'The project file is damaged.'],
    ['newer_version', 'The project was created by a newer version of the app.'],
    ['io', 'Could not read the project. Check access to the folder.'],
  ] as const)('%s: reason with a step, folder name, path in title and below', (code, reason) => {
    const row = renderBroken(code);

    expect(screen.getByTestId('project-error').textContent).toContain(reason);
    expect(row.textContent).toContain('broken');
    expect(row.getAttribute('title')).toBe(path);
    expect(screen.getByTestId('project-error-path').textContent).toBe(path);
  });

  it('the row is not dimmed and cannot be opened; only io avoids the word "damaged"', () => {
    const row = renderBroken('io');

    expect((row as HTMLButtonElement).disabled).toBe(true);
    expect(row.className).not.toContain('opacity');
    expect(row.textContent).not.toContain('damaged');
  });
});

describe('ProjectRow: a long name', () => {
  const LONG = 'A project name long enough that the row has to cut it with an ellipsis';

  async function rowOf(isRepeated: boolean) {
    const { dir, manifest } = await seededProject();
    const named = { ...manifest, name: LONG };

    render(
      <ProjectRow
        listing={{ dir, manifest: named }}
        repeated={isRepeated ? new Set([nameKey(LONG)]) : new Set()}
        onOpen={vi.fn()}
      />,
    );

    return screen.getByText(LONG);
  }

  it('gives the cut name a title with the whole name', async () => {
    expect((await rowOf(false)).getAttribute('title')).toBe(LONG);
  });

  it('does so for a name that repeats, next to the folder name', async () => {
    expect((await rowOf(true)).getAttribute('title')).toBe(LONG);
  });
});
