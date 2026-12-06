import { useState } from 'react';
import { Dialog, DialogClose } from '../../ui/components/dialog';
import { Button } from '../../ui/components/button';
import { Select } from '../../ui/components/select';
import { SegmentedControl } from '../../ui/components/segmented';
import { Switch } from '../../ui/components/switch';
import { LANGUAGES, detectLanguage, useTranslation } from '../../i18n';
import type { Language } from '../../i18n';
import type { Settings, Theme } from '../../storage/settings';
import { useAppContext } from '../app-context';

export interface SettingsDialogProps {
  open: boolean;
  onClose(): void;
}

// Названия языков не переводятся: каждый показан на своём языке.
const LANGUAGE_NAMES: Record<Language, string> = {
  en: 'English',
  ru: 'Русский',
  uk: 'Українська',
};

const THEMES: Theme[] = ['dark', 'light', 'system'];

const isLanguage = (value: string | undefined): value is Language =>
  (LANGUAGES as readonly string[]).includes(value ?? '');

type SettingsError = 'settings.saveFailed' | 'projects.changeFolderFailed';

const rowClass = 'grid grid-cols-[--spacing(40)_minmax(0,1fr)] gap-x-4';

export function SettingsDialog({ open, onClose }: SettingsDialogProps) {
  const { t, i18n } = useTranslation();
  const { settings, updateSettings, projectsRoot, platform } = useAppContext();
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
    if (!result.ok) setError(failure);
  };

  const changeFolder = async () => {
    setError(null);
    const picked = await platform.pickDirectory();
    if (picked === null || picked === projectsRoot) return;
    await apply({ projectsRoot: picked }, 'projects.changeFolderFailed');
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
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
            if (isLanguage(value)) void apply({ language: value }, 'settings.saveFailed');
          }}
        />
        <div className={`${rowClass} items-center`}>
          <span id="settings-theme-label" className="text-caption text-muted">
            {t('settings.theme.title')}
          </span>
          <SegmentedControl
            data-testid="settings-theme"
            className="justify-self-start"
            aria-labelledby="settings-theme-label"
            value={settings.theme}
            onValueChange={(value) => void apply({ theme: value as Theme }, 'settings.saveFailed')}
            options={THEMES.map((theme) => ({ value: theme, label: t(`settings.theme.${theme}`) }))}
          />
        </div>
        <div className={`${rowClass} items-start`}>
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
        <div className={`${rowClass} items-center`}>
          <span className="text-caption text-muted">{t('settings.projectsFolder')}</span>
          <div className="flex items-center justify-between gap-3">
            <code
              className="min-w-0 break-all font-mono text-caption"
              data-testid="settings-projects-folder"
            >
              {projectsRoot}
            </code>
            <Button data-testid="settings-change-folder" onClick={() => void changeFolder()}>
              {t('projects.changeFolder')}
            </Button>
          </div>
        </div>
        {error ? (
          <p role="alert" className="text-body text-danger" data-testid="settings-error">
            {t(error)}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
