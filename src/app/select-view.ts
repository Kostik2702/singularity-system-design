import type { AppView } from '../common/types/app/select-view';
import { APP_VIEW } from '../common/constants/app/app-view';

/** Picks the root view from a URL query string such as `?gallery`. */
export function selectView(search: string): AppView {
  return new URLSearchParams(search).has('gallery') ? APP_VIEW.gallery : APP_VIEW.app;
}
