import type { AppView } from '../common/types/app/select-view';

/** Picks the root view from a URL query string such as `?gallery`. */
export function selectView(search: string): AppView {
  return new URLSearchParams(search).has('gallery') ? 'gallery' : 'app';
}
