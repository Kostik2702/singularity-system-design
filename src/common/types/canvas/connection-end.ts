/** The part of `Document` the lookup needs; jsdom has no `elementsFromPoint`, so it may be missing. */
export interface HitTest {
  elementsFromPoint?: (x: number, y: number) => Element[];
}
