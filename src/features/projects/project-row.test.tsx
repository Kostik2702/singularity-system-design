import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n } from '../../i18n';
import { MemoryStorage } from '../../storage/adapters/memory/memory-storage';
import { createProject } from '../../storage/projects';
import type { Project } from '../../storage/projects';
import { ProjectRow } from './project-row';

beforeEach(() => initI18n('en'));
afterEach(cleanup);

async function seededProject(): Promise<Project> {
  const clock = { now: () => new Date('2026-03-05T12:00:00Z') };
  const created = await createProject(new MemoryStorage(), '/projects', 'Row', clock);
  if (!created.ok) throw new Error('seed failed');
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
