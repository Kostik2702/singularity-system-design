export interface PaletteProps {
  /** Enter or a click on an item: add a node of this type at the centre of the sheet. */
  onAdd(type: string): void;
}
