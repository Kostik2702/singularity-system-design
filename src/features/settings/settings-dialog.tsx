import { useState } from 'react';
import type {
  ProjectsFolderRowProps,
  SettingsDialogProps,
  SettingsError,
} from '../../common/types/features/settings/settings-dialog';
import type { Settings, SettingsTheme } from '../../common/types/storage/settings';
import { THEME_MODE } from '../../common/constants/shared/theme-mode';
import { Dialog, DialogClose } from '../../ui/components/dialog';
import { Button } from '../../ui/components/button';
import { Select } from '../../ui/components/select';
import { SegmentedControl } from '../../ui/components/segmented';
import { labelledRowClass } from '../../ui/components/styles';
import { Switch } from '../../ui/components/switch';
import { LANGUAGES, LANGUAGE_NAMES, detectLanguage, isLanguage, useTranslation } from '../../i18n';
import { useAppContext } from '../app-context';
import { useChangeProjectsFolder } from '../app-context/use-change-projects-folder';

const THEMES: SettingsTheme[] = [THEME_MODE.dark, THEME_MODE.light, THEME_MODE.system];

export function SettingsDialog({ open, onClose }: SettingsDialogProps) {
  const { t, i18n } = useTranslation();
  const { settings, updateSettings, projectsRoot } = useAppContext();
  const { change: pickFolder } = useChangeProjectsFolder();
  const [error, setError] = useState<SettingsError | null>(null);

  // null = язык системы: показываем тот, что действует сейчас.
  const activeLanguage = isLanguage(i18n.resolvedLanguage)
    ? i18n.resolvedLanguage
    : detectLanguage();
  const shownLanguage = settings.language ?? activeLanguage;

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

    if (await pickFolder()) {
      setError('common.changeFolderFailed');
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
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
          onValueChange={(value) => {
            if (isLanguage(value)) {
              void apply({ language: value }, 'settings.saveFailed');
            }
          }}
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
            onValueChange={(value) => void apply({ theme: value }, 'settings.saveFailed')}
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
              onCheckedChange={(checked) =>
                void apply({ autosave: checked }, 'settings.saveFailed')
              }
            />
            <p className="text-caption text-muted">{t('settings.autosave.hint')}</p>
          </div>
        </div>
        <ProjectsFolderRow projectsRoot={projectsRoot} onChange={() => void changeFolder()} />
        {error ? (
          <p role="alert" className="text-body text-danger" data-testid="settings-error">
            {t(error)}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

function ProjectsFolderRow({ projectsRoot, onChange }: ProjectsFolderRowProps) {
  const { t } = useTranslation();

  return (
    <div className={`${labelledRowClass} items-center`}>
      <span className="text-caption text-muted">{t('settings.projectsFolder')}</span>
      <div className="flex items-center justify-between gap-3">
        <code
          className="min-w-0 break-all font-mono text-caption"
          data-testid="settings-projects-folder"
        >
          {projectsRoot}
        </code>
        <Button data-testid="settings-change-folder" onClick={onChange}>
          {t('common.changeFolder')}
        </Button>
      </div>
    </div>
  );
}
