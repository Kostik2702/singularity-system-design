/** What the runs came across: too little of it, and they have proved nothing. */
export interface Met {
  /** Files written over after a copy. */
  copiedOver: number;
  /** Files written over with no copy: the window knew them. */
  knownOver: number;
  /** Changes of another program between two calls of a save. */
  changedInSave: number;
  refusedByStorage: number;
  /** Saves refused for what lies there: a newer version, another diagram. */
  refusedByFile: number;
  startedOver: number;
  reversed: number;
  /** An earlier content laid in its place again. */
  putBack: number;
  orphanCopied: number;
  /** Files with an entry written twice, copied and written over. */
  twiceCopied: number;
  /** Such files read at an entry. */
  twiceEntered: number;
  /** Bars that gave the entry written twice as the reason. */
  twiceTold: number;
  /** Files that came after the last look: no window can know of them. */
  unguarded: number;
}

export function nothingMet(): Met {
  return {
    copiedOver: 0,
    knownOver: 0,
    changedInSave: 0,
    refusedByStorage: 0,
    refusedByFile: 0,
    startedOver: 0,
    reversed: 0,
    putBack: 0,
    orphanCopied: 0,
    twiceCopied: 0,
    twiceEntered: 0,
    twiceTold: 0,
    unguarded: 0,
  };
}
