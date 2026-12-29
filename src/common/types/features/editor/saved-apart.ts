export interface SavedApartSchema {
  id: string;
  lacks: boolean;
  /** Where the focus was before the window. */
  opener: HTMLElement | null;
}
