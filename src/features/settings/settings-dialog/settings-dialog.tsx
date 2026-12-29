import { useState } from 'react';
import type {
  SettingsDialogProps,
  SettingsError,
} from '../../../common/types/features/settings/settings-dialog';
import type { Settings, SettingsTheme } from '../../../common/types/storage/settings';
import { THEME_MODE } from '../../../common/constants/shared/theme-mode';
import { Dialog, DialogClose } from '../../../ui/components/dialog';
import { Button } from '../../../ui/components/button';
import { Select } from '../../../ui/components/select';
import { SegmentedControl } from '../../../ui/components/segmented';
import { labelledRowClass } from '../../../ui/components/styles';
import { Switch } from '../../../ui/components/switch';
import {
  LANGUAGES,
  LANGUAGE_NAMES,
  detectLanguage,
  isLanguage,
  useTranslation,
} from '../../../i18n';
import { useAppContext } from '../../app-context';
import { useChangeProjectsFolder } from '../../app-context/use-change-projects-folder';
import { ProjectsFolderRow } from './projects-folder-row';

const THEMES: SettingsTheme[] = [THEME_MODE.dark, THEME_MODE.light, THEME_MODE.system];

export function SettingsDialog({ open, onClose }: SettingsDialogProps) {
  const { t, i18n } = useTranslation();
  const { settings, updateSettings, projectsRoot } = useAppContext();
  const { change: pickFolder } = useChangeProjectsFolder();
  const [error, setError] = useState<SettingsError | null>(null);

  const shownLanguage = shownLanguageOf(settings.language, i18n.resolvedLanguage);

  // Значение уже применено контекстом; при сбое записи его не откатываем, только сообщаем.
  const apply = async (patch: Partial<Settings>, failure: SettingsError) => {
    setError(null);
    const result = await updateSettings(patch);

    if (!result.ok) {
      setError(failure);
    }
  };

  const changeFolder = async () => {
    setError(null);

    const isFolderFailed = await pickFolder();

    if (isFolderFailed) {
      setError('common.changeFolderFailed');
    }
  };

  function handleOpenChange(next: boolean) {
    if (!next) {
      onClose();
    }
  }

  function handleLanguageChange(value: string) {
    if (isLanguage(value)) {
      void apply({ language: value }, 'settings.saveFailed');
    }
  }

  function handleThemeChange(theme: SettingsTheme) {
    void apply({ theme }, 'settings.saveFailed');
  }

  function handleAutosaveChange(autosave: boolean) {
    void apply({ autosave }, 'settings.saveFailed');
  }

  function handleChangeFolder() {
    void changeFolder();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={handleOpenChange}
      title={t('settings.title')}
      size="lg"
      actions={
        <DialogClose asChild>
          <Button variant="primary" data-testid="settings-done">
            {t('common.done')}
          </Button>
        </DialogClose>
      }
    >
      <div className="flex flex-col gap-5" data-testid="settings-dialog">
        <Select
          label={t('settings.language')}
          data-testid="settings-language"
          labelPlacement="start"
          triggerWidth="fixed"
          options={LANGUAGES.map((code) => ({ value: code, label: LANGUAGE_NAMES[code] }))}
          value={shownLanguage}
          onValueChange={handleLanguageChange}
        />
        <div className={`${labelledRowClass} items-center`}>
          <span id="settings-theme-label" className="text-caption text-muted">
            {t('settings.theme.title')}
          </span>
          <SegmentedControl
            data-testid="settings-theme"
            className="justify-self-start"
            aria-labelledby="settings-theme-label"
            value={settings.theme}
            onValueChange={handleThemeChange}
            options={THEMES.map((theme) => ({ value: theme, label: t(`settings.theme.${theme}`) }))}
          />
        </div>
        <div className={`${labelledRowClass} items-start`}>
          <span id="settings-autosave-label" className="text-caption text-muted">
            {t('settings.autosave.title')}
          </span>
          <div className="flex flex-col gap-1.5">
            <Switch
              data-testid="settings-autosave"
              aria-labelledby="settings-autosave-label"
              checked={settings.autosave}
              onCheckedChange={handleAutosaveChange}
            />
            <p className="text-caption text-muted">{t('settings.autosave.hint')}</p>
          </div>
        </div>
        <ProjectsFolderRow projectsRoot={projectsRoot} onChange={handleChangeFolder} />
        {error ? (
          <p role="alert" className="text-body text-danger" data-testid="settings-error">
            {t(error)}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

function shownLanguageOf(chosen: Settings['language'], resolved: string | undefined) {
  // null = язык системы: показываем тот, что действует сейчас.
  const activeLanguage = isLanguage(resolved) ? resolved : detectLanguage();

  return chosen ?? activeLanguage;
}
