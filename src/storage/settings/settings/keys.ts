import type {
  Settings,
  ValueSettingsKey,
  ScalarSettingsKey,
  KnownSettingsKey,
} from '../../../common/types/storage/settings';
import { LANGUAGE } from '../../../common/constants/shared/language';
import { THEME_MODE } from '../../../common/constants/shared/theme-mode';
import { isKeyedObject } from '../../serialization/keyed-object';

export const LANGUAGE_VALUES = [LANGUAGE.en, LANGUAGE.ru, LANGUAGE.uk] as const;
export const THEME_VALUES = [THEME_MODE.dark, THEME_MODE.light, THEME_MODE.system] as const;
export const SETTINGS_FORMAT_VERSION = 1;

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  formatVersion: SETTINGS_FORMAT_VERSION,
  language: null,
  theme: THEME_MODE.dark,
  autosave: true,
  projectsRoot: null,
});

// Contract order of the known keys; also the order they are written in.
export const KNOWN_KEYS = [
  'formatVersion',
  'language',
  'theme',
  'autosave',
  'projectsRoot',
  'exportFolders',
] as const;

export const VALUE_KEYS = KNOWN_KEYS.filter(
  (key): key is ValueSettingsKey => key !== 'formatVersion',
);
// `exportFolders` is optional and judged entry by entry, the rest fall back to their default as a whole.
export const SCALAR_KEYS = VALUE_KEYS.filter(
  (key): key is ScalarSettingsKey => key !== 'exportFolders',
);

function isStringMap(value: unknown): boolean {
  return isKeyedObject(value) && Object.values(value).every((entry) => typeof entry === 'string');
}

export const validators: Record<ValueSettingsKey, (value: unknown) => boolean> = {
  language: (value) => value === null || (LANGUAGE_VALUES as readonly unknown[]).includes(value),
  theme: (value) => (THEME_VALUES as readonly unknown[]).includes(value),
  autosave: (value) => typeof value === 'boolean',
  projectsRoot: (value) => value === null || typeof value === 'string',
  exportFolders: isStringMap,
};

export function isKnownKey(key: string): key is KnownSettingsKey {
  return (KNOWN_KEYS as readonly string[]).includes(key);
}
