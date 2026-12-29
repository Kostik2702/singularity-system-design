// SSD-822 (tester), S-23 and NFR-1: no reversal waits, and a way out and the close of the window make the calls they
// made before the ticket. The journals were taken by this very file on e271130, the commit before the change.
import { cleanup } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { calm, contractsText, stand, type Stand } from './leave-wait';

beforeAll(() => import('../../../src/features/editor/screen/session-contracts'));
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const edited = async (autosave: boolean) => {
  const t = await stand({ autosave });

  t.rename('Z');

  return t;
};

const STATES: Record<string, () => Promise<Stand>> = {
  'no edits': () => stand(),
  'autosave off, an edit': () => edited(false),
  'autosave on, an edit': () => edited(true),
  'autosave off, reversed with the contracts loaded': async () => {
    const t = await stand({ autosave: false });

    await t.alpha.contracts.enter();
    await t.press();
    expect(t.from()).toBe('b');

    return t;
  },
  'the contracts are read for their view and never come': async () => {
    const t = await stand();
    const held = t.storage.hold('readText', (p) => p === t.paths.contracts);

    void t.alpha.contracts.enter();
    await held.reached;

    return t;
  },
  'a newer file is known, "Reverse" was refused at once': async () => {
    const t = await stand({
      contracts: (ids) => contractsText(ids.alpha, {}, { formatVersion: 999 }),
    });

    await t.alpha.contracts.enter();
    await t.press();
    expect(t.notice()?.kind).toBe('reverseNewerVersion');

    return t;
  },
};

const REFERENCE: Record<string, object> = {
  'a newer file is known, "Reverse" was refused at once': {
    closed: { asked: [], calls: [], window: 'closed' },
    left: {
      askedInTheCall: false,
      calls: ['readText schemas/beta.json'],
      open: 'Beta',
      questions: 0,
    },
  },
  'autosave off, an edit': {
    closed: { asked: ['unsaved'], calls: [], window: 'deciding' },
    left: { askedInTheCall: true, calls: [], open: 'Alpha', questions: 1 },
  },
  'autosave off, reversed with the contracts loaded': {
    closed: { asked: ['unsaved'], calls: [], window: 'deciding' },
    left: { askedInTheCall: true, calls: [], open: 'Alpha', questions: 1 },
  },
  'autosave on, an edit': {
    closed: {
      asked: [],
      calls: [
        'readText project.json',
        'readBytes schemas/alpha.json',
        'writeText schemas/alpha.json',
        'readText project.json',
        'writeText project.json',
      ],
      window: 'closed',
    },
    left: {
      askedInTheCall: false,
      calls: [
        'readText project.json',
        'readBytes schemas/alpha.json',
        'writeText schemas/alpha.json',
        'readText project.json',
        'writeText project.json',
        'readText schemas/beta.json',
      ],
      open: 'Beta',
      questions: 0,
    },
  },
  'no edits': {
    closed: { asked: [], calls: [], window: 'closed' },
    left: {
      askedInTheCall: false,
      calls: ['readText schemas/beta.json'],
      open: 'Beta',
      questions: 0,
    },
  },
  'the contracts are read for their view and never come': {
    closed: { asked: [], calls: [], window: 'closed' },
    left: {
      askedInTheCall: false,
      calls: ['readText schemas/beta.json'],
      open: 'Beta',
      questions: 0,
    },
  },
};

it.each(Object.keys(STATES))('%s', async (name) => {
  const leaving = await STATES[name]!();

  await calm();
  let mark = leaving.mark();

  leaving.session.select(leaving.ids.beta);
  const inTheCall = leaving.question() !== null;

  await calm();
  const left = {
    askedInTheCall: inTheCall,
    questions: leaving.questions.length,
    open: leaving.openId() === leaving.ids.beta ? 'Beta' : 'Alpha',
    calls: leaving.calls(mark),
  };

  cleanup();
  const closing = await STATES[name]!();

  await calm();
  mark = closing.mark();
  const close = closing.closeWindow();

  await calm();
  const closed = { window: close.state, asked: closing.windowAsked, calls: closing.calls(mark) };

  expect({ left, closed }).toEqual(REFERENCE[name]);
});
