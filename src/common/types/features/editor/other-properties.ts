export interface OtherProperty {
  /** Where the entry lives, so two entries with the same key stay distinct. */
  origin: 'item' | 'props';
  key: string;
  /** Strings verbatim, everything else as pretty-printed JSON. */
  text: string;
}
