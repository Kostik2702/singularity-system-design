// @vitest-environment node
// What the user and the other program may do in a step, drawn by the seed.

const KINDS = [
  'sheet',
  'field',
  'reverse',
  'undo',
  'redo',
  'save',
  'save',
  'save',
  'create',
  'rename X',
  'rename Z',
  'delete D',
  'delete X',
  'to Z and back',
  'leave',
  'close',
] as const;

export type Kind = (typeof KINDS)[number];
const OUTSIDE = [
  'X goes with its files',
  'X goes with its files',
  'the entry goes',
  'the entry and S go',
  'the entry and C go',
  'the entry returns',
  'X returns whole',
  'S goes',
  'S returns',
  'C goes',
  'C returns',
  'C changes',
  'S returns, C changes',
  'the entry goes, C changes',
  'the entry goes, C is of Z',
  'the entry goes, C is of a gone schema',
  'the entry goes, C is newer',
  'Y takes the place',
] as const;

export type Outside = (typeof OUTSIDE)[number];
const HANDS = ['sheet', 'field', 'reverse', 'undo', 'save'] as const;

export type Hand = (typeof HANDS)[number];
export interface Step {
  kind: Kind;
  between?: Outside;
  mid: { callNumber: number; act: Outside }[];
  failures: number[];
  answer: 'save' | 'discard';
  /** What the user does right before the call number `callNumber` of the action. */
  hands?: { callNumber: number; act: Hand }[];
}

export function draw(random: () => number): Step {
  const pick = <Item>(all: readonly Item[]): Item => all[Math.floor(random() * all.length)]!;
  const kind = pick(KINDS);
  const many = random();
  const mid: Step['mid'] = [];

  const countOf = () => {
    if (many < 0.5) {
      return 0;
    }

    if (many < 0.85) {
      return 1;
    }

    return 3;
  };

  const count = countOf();

  for (let i = 0; i < count; i += 1) {
    mid.push({ callNumber: 1 + Math.floor(random() * 16), act: pick(OUTSIDE) });
  }

  return {
    kind,
    between: random() < 0.35 ? pick(OUTSIDE) : undefined,
    mid,
    failures: random() < 0.25 ? [1 + Math.floor(random() * 16)] : [],
    answer: pick(['save', 'discard'] as const),
  };
}

export function drawHands(random: () => number): NonNullable<Step['hands']> {
  return Array.from({ length: Math.floor(random() * 3) }, () => ({
    callNumber: 1 + Math.floor(random() * 16),
    act: HANDS[Math.floor(random() * HANDS.length)]!,
  }));
}

/** The way to an unedited save over what lies there, too long for chance: saved, X goes, Z renamed, a half returns. */
export function drawScene(random: () => number): Step[] {
  const pick = <Item>(all: readonly Item[]): Item => all[Math.floor(random() * all.length)]!;
  const plain = { mid: [], failures: [], answer: 'save' } as const;
  const save = (between?: Outside): Step => ({
    ...plain,
    mid: [],
    kind: 'save',
    between,
    failures: random() < 0.5 ? [1 + Math.floor(random() * 10)] : [],
  });
  const back = [
    'S returns, C changes',
    'S returns, C changes',
    'C changes',
    'S returns',
    'X returns whole',
  ] as const;

  return [
    { ...plain, mid: [], failures: [], kind: 'save' },
    { ...plain, mid: [], failures: [], kind: 'rename Z', between: 'X goes with its files' },
    save(pick(back)),
    save(random() < 0.5 ? pick(back) : undefined),
  ];
}
