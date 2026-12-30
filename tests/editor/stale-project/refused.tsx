import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { expect } from 'vitest';
import type { Language } from '@/common/types/i18n/languages';
import type { World } from '@tests/storage/stale-project/support';
import { toJsonText } from '@tests/storage/stale-project/support';
import type { Room } from './apart-room';
import { store, ready, retitle, CONTRACTS_PATH_X, SCHEMA_X } from './apart-room';

const BACK: Record<Language, string> = { ru: 'К схеме', en: 'Back to schema', uk: 'До схеми' };

/** The title of the contract is edited in the contracts view, and the person is back at the sheet. */
export async function editEntryTitle({ user }: Room, title: string, language: Language = 'ru') {
  act(() => store().select({ nodes: [], edges: ['e_1'] }));
  fireEvent.click(await screen.findByTestId('contracts-entry'));
  const back = () => screen.findAllByRole('button', { name: BACK[language], hidden: true });

  await back();
  await ready();
  retitle(title);
  const [first] = await back();

  if (!first) {
    throw new Error('no way back');
  }

  await user.click(first);
  await screen.findByTestId('title-block');
}

/** The contract of X says something of a side, so a reversal of its edge changes both files. */
export async function makeTwoSided(world: World) {
  const doc = JSON.parse(await world.get(CONTRACTS_PATH_X)) as { edges: { e_1: object[] } };

  doc.edges.e_1[0] = { ...doc.edges.e_1[0], responsibility: { from: 'A' } };
  await world.put(CONTRACTS_PATH_X, toJsonText(doc));
}

/** "Reverse the edge" in the inspector. */
export async function reverseArrow({ user }: Room) {
  act(() => store().select({ nodes: [], edges: ['e_1'] }));
  await user.click(await screen.findByTestId('inspector-reverse'));
  await waitFor(() => expect(store().hasUnsavedLink).toBe(true));
}

export function partsOfPath(path: string) {
  if (path.endsWith(CONTRACTS_PATH_X)) {
    return ['contracts'];
  }

  if (path.endsWith(SCHEMA_X.file)) {
    return ['sheet'];
  }

  return [];
}
