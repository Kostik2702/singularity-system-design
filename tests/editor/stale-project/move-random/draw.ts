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

/** Drawn by `drawRefusal` alone: one more in the list above would change every run of a seed. */
type OutsideRefusing =
  'S is of another schema' | 'S is newer' | 'S returns changed' | 'C is of Z' | 'C is newer';

/** Drawn by `drawForeign` alone, for the same reason. */
type OutsideForeign =
  'S is foreign' | 'S has marks of git' | 'S in other indents' | 'S has another name';

export type Outside = (typeof OUTSIDE)[number] | OutsideRefusing | OutsideForeign;
const HANDS = ['sheet', 'field', 'reverse', 'undo', 'save'] as const;

export type Hand = (typeof HANDS)[number];

/** The write that lands and answers with an error. */
export type Landing = 'the sheet' | 'the copy' | 'the record';

export interface Step {
  kind: Kind;
  between?: Outside;
  mid: { callNumber: number; act: Outside }[];
  failures: number[];
  answer: 'save' | 'discard';
  /** What the user does right before the call number `callNumber` of the action. */
  hands?: { callNumber: number; act: Hand }[];
  landing?: Landing;
}

function pickerOf(random: () => number) {
  return <Item>(all: readonly Item[]): Item => all[Math.floor(random() * all.length)]!;
}

export function draw(random: () => number): Step {
  const pick = pickerOf(random);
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
    mid.push({ callNumber: 1 + Math.floor(random() * 20), act: pick(OUTSIDE) });
  }

  return {
    kind,
    between: random() < 0.35 ? pick(OUTSIDE) : undefined,
    mid,
    failures: random() < 0.25 ? [1 + Math.floor(random() * 20)] : [],
    answer: pick(['save', 'discard'] as const),
  };
}

export function drawHands(random: () => number): NonNullable<Step['hands']> {
  return Array.from({ length: Math.floor(random() * 3) }, () => ({
    callNumber: 1 + Math.floor(random() * 20),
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

const REFUSING_SHEETS = ['S is of another schema', 'S is newer'] as const;
const REFUSING_CONTRACTS = ['C is of Z', 'C is newer'] as const;
const SHEET_AFTER = [
  undefined,
  'S goes',
  'S returns',
  'S returns changed',
  'S returns changed',
  'S returns, C changes',
  'X returns whole',
] as const;
const CONTRACTS_AFTER = [undefined, 'C goes', 'C returns', 'C changes'] as const;
/** The first calls of a save: `project.json`, the sheet, then the mark and the contracts, or a write of the sheet. */
const CALLS_TO_FAIL = [1, 2, 3, 4] as const;

interface Refusing {
  isMeanwhile: boolean;
  autosave: boolean;
}

function plainStep(kind: Kind, between?: Outside): Step {
  return { kind, between, mid: [], failures: [], answer: 'save' };
}

/** The disk fails in the save that follows a refusal; what lies there may have changed or not. */
function drawFailing(random: () => number, between?: Outside): Step {
  return { ...plainStep('save', between), failures: [pickerOf(random)(CALLS_TO_FAIL)] };
}

/**
 * The saves after a refusal and "Undo". In a part of the runs a refusal of another kind comes first, by the disk or,
 * for the contracts, over a sheet that is not of X either: the first refusal has to outlive it.
 */
function drawNext(random: () => number, isOfSheet: boolean): Step[] {
  const pick = pickerOf(random);
  const after = isOfSheet ? SHEET_AFTER : CONTRACTS_AFTER;
  const next = plainStep('save', pick(after));
  const way = random();

  if (way < 0.5) {
    return [next];
  }

  if (isOfSheet || way < 0.7) {
    return [drawFailing(random, random() < 0.5 ? undefined : pick(after)), next];
  }

  const refused = plainStep('save', pick(REFUSING_SHEETS));

  return [refused, drawFailing(random), plainStep('save', 'S returns, C changes')];
}

/**
 * Undone inside a good write, and the write that follows at once is refused, over what another program has put there
 * or by the disk: the disk keeps what was undone. With autosave on the edit itself is written.
 */
function drawLag(random: () => number, { autosave }: Refusing): Step[] {
  const pick = pickerOf(random);
  const isOfSheet = random() < 0.5;
  const callNumber = isOfSheet ? 6 : 8;
  const refusing = pick(isOfSheet || random() < 0.7 ? REFUSING_SHEETS : REFUSING_CONTRACTS);
  const isByDisk = random() < 0.2;
  const inside: Partial<Step> = {
    hands: [{ callNumber: 4, act: 'undo' }],
    mid: isByDisk ? [] : [{ callNumber, act: refusing }],
    failures: isByDisk ? [callNumber] : [],
  };
  const edit = plainStep(isOfSheet ? 'sheet' : 'field');
  const next = drawNext(random, refusing.startsWith('S'));

  return autosave
    ? [{ ...edit, ...inside }, ...next]
    : [edit, { ...plainStep('save'), ...inside }, ...next];
}

/** The way to a write refused over what is not of X, "Undo" and what the other program does next. */
export function drawRefusal(random: () => number, setting: Refusing): Step[] {
  const pick = pickerOf(random);
  const when = setting.isMeanwhile ? random() : 0;

  if (when > 0.5) {
    return drawLag(random, setting);
  }

  const isOfSheet = random() < 0.7;
  const edit = plainStep(
    pick(isOfSheet ? ['sheet', 'sheet', 'field', 'reverse'] : ['field', 'reverse']),
  );
  const refused = plainStep('save', pick(isOfSheet ? REFUSING_SHEETS : REFUSING_CONTRACTS));
  const next = drawNext(random, isOfSheet);

  if (when < 0.3) {
    return [edit, refused, plainStep('undo'), ...next];
  }

  const callNumber = 1 + Math.floor(random() * 8);

  return [edit, { ...refused, hands: [{ callNumber, act: 'undo' }] }, ...next];
}

const FOREIGN_SHEETS = [
  'S is foreign',
  'S is foreign',
  'S has marks of git',
  'S in other indents',
  'S has another name',
  'S is of another schema',
  'S is newer',
  'S returns changed',
] as const;
const LANDINGS: readonly Landing[] = ['the sheet', 'the copy', 'the record'];
/** The calls of a save over an unknown sheet: two reads, the list, the copy, a read, the sheet, then `project.json`. */
const FOREIGN_CALLS = [2, 4, 4, 4, 5, 6, 6, 8] as const;
const ROUNDS = 4;

/** The disk refuses a call of the save or lets it land with an error, or does neither. */
function drawTrouble(random: () => number): Pick<Step, 'failures' | 'landing'> {
  const pick = pickerOf(random);
  const way = random();

  if (way < 0.35) {
    return { failures: [pick(FOREIGN_CALLS)] };
  }

  return way < 0.65 ? { failures: [], landing: pick(LANDINGS) } : { failures: [] };
}

/**
 * `ROUNDS` in a row: an edit over a sheet of another program, written by the autosave or by the save after it. When the
 * last sheet is of another schema, X is deleted over such a one: chance alone hardly ever does it.
 */
export function drawForeign(random: () => number, { autosave }: { autosave: boolean }): Step[] {
  const pick = pickerOf(random);
  const steps = Array.from({ length: ROUNDS }, () => {
    const edit = plainStep('sheet', pick(FOREIGN_SHEETS));
    const save = plainStep('save');
    const trouble = drawTrouble(random);

    return autosave ? [{ ...edit, ...trouble }, save] : [edit, { ...save, ...trouble }];
  }).flat();
  const lastSheet = steps.findLast(({ between }) => between !== undefined)?.between;

  return lastSheet === 'S is of another schema'
    ? [...steps, plainStep('delete X', lastSheet)]
    : steps;
}
