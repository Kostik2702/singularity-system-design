export type View = 'gallery' | 'app';

/** Picks the root view from a URL query string such as `?gallery`. */
export function selectView(search: string): View {
  return new URLSearchParams(search).has('gallery') ? 'gallery' : 'app';
}
