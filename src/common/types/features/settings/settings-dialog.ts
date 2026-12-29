export interface SettingsDialogProps {
  open: boolean;
  onClose(): void;
}

export type SettingsError = 'settings.saveFailed' | 'common.changeFolderFailed';
