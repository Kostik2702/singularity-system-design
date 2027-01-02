// The whole application over a storage in memory, and its bars. A tone is told by its role: a warning is a `status` in
// the yellow bars, an error is an `alert`.
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect } from 'vitest';
import { App } from '@/app/App';
import type { Platform } from '@/common/types/app/platform';
import type { Language } from '@/common/types/i18n/languages';
import { SETTINGS_DIR, SETTINGS_PATH, makePlatform } from '@/features/app-context/test-support';
import { DEFAULT_SETTINGS, saveSettings } from '@/storage/settings';
import { shop } from '@tests/storage/foreign-file/support';
import { Tap } from '@tests/storage/stale-project/support';
import type { Seed } from '@tests/storage/stale-project/support';

export const PATH = '/work/proj/schemas/a.json';

export function statuses() {
  return within(screen.getByTestId('warning-bars'))
    .queryAllByRole('status')
    .map((element) => element.textContent);
}

export function alerts() {
  return screen.queryAllByRole('alert').map((element) => element.textContent);
}

export function item(name: string) {
  const found = screen
    .getAllByTestId('schema-item')
    .find((element) => element.textContent?.includes(name));

  return found ?? expect.fail(`no ${name} in the list`);
}

export async function start(language: Language = 'ru', seeds?: Seed[]) {
  window.history.replaceState({}, '', '/');
  const world = await shop(seeds);

  await world.inner.mkdir(SETTINGS_DIR);
  await saveSettings(world.inner, SETTINGS_PATH, {
    ...DEFAULT_SETTINGS,
    autosave: false,
    language,
    projectsRoot: world.root,
  });
  const platform: Platform = {
    ...makePlatform(new Tap(world.inner)),
    onCloseRequested: async () => () => undefined,
  };

  render(<App platform={async () => platform} />);
  const user = userEvent.setup();

  const [row] = await screen.findAllByTestId('project-row');

  await user.click(row ?? expect.fail('no project'));
  await waitFor(() => expect(screen.getByTestId('title-block').textContent).toContain('Заказы'));

  return { world, user };
}

export type Stage = Awaited<ReturnType<typeof start>>;

export async function remove({ user }: Stage, name: string): Promise<void> {
  await user.click(within(item(name)).getByRole('button', { name: 'Удалить схему' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Удалить' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}
