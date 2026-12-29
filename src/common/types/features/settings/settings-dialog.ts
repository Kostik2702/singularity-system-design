export interface SettingsDialogProps {
  open: boolean;
  onClose(): void;
}

export type SettingsError = 'settings.saveFailed' | 'common.changeFolderFailed';

export interface ProjectsFolderRowProps {
  projectsRoot: string;
  onChange(): void;
}
