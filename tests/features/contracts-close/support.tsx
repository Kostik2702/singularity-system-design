import type { Platform } from '@/common/types/app/platform';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { DEFAULT_SETTINGS } from '@/storage/settings/index';
import { useSettingsStore } from '@/app/use-settings-store';
import { useUnsavedWorkRegistry } from '@/app/use-unsaved-work-registry';
import { useCloseGuard } from '@/app/use-close-guard';
import { AppContextProvider } from '@/features/app-context/index';
import { fakeAppContext } from '@/features/app-context/test-support';
import { EditorScreen } from '@/features/editor/screen/index';
import { CloseGuardDialog } from '@/app/close-guard-dialog';

function ignoreBack() {}

export function CloseHarness(props: {
  platform: Platform;
  storage: ScriptedStorage;
  dir: string;
  autosave: boolean;
}) {
  const initial = { ...DEFAULT_SETTINGS, autosave: props.autosave };
  const settings = useSettingsStore(props.platform, initial);
  const registry = useUnsavedWorkRegistry();
  const guard = useCloseGuard(props.platform, registry, settings);

  return (
    <>
      <AppContextProvider
        value={fakeAppContext({
          storage: props.storage,
          settings: initial,
          setUnsavedWork: registry.setUnsavedWork,
        })}
      >
        <EditorScreen dir={props.dir} onBack={ignoreBack} />
      </AppContextProvider>
      <CloseGuardDialog guard={guard} />
    </>
  );
}

export function createNamedMessage(id: string, name: string, extra: Record<string, unknown>) {
  return {
    id,
    form: 'async',
    name,
    channel: 'orders',
    direction: 'forward',
    ...extra,
  };
}
