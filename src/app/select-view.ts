import type { AppView } from '@/common/types/app/select-view';
import { APP_VIEW } from '@/common/constants/app/app-view';

export function selectView(search: string): AppView {
  return new URLSearchParams(search).has('gallery') ? APP_VIEW.gallery : APP_VIEW.app;
}
