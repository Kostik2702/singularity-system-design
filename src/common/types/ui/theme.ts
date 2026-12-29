import type { ValueOf } from '@/common/types/shared/value-of';
import type { THEME_MODE } from '@/common/constants/shared/theme-mode';

export type ThemeMode = ValueOf<typeof THEME_MODE>;

export type ResolvedTheme = typeof THEME_MODE.dark | typeof THEME_MODE.light;
