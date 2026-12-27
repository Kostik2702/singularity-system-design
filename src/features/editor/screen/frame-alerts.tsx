import {
  createContext,
  useContext,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { useBeyondLimit } from '../../../canvas';
import type { EditorStore } from '../../../editor';
import { useTranslation } from '../../../i18n';
import type { SharedFile } from '../../../storage/projects';
import { Notice } from '../../../ui/components/notice';
import { errorReason } from '../../app-context';
import { screenOf } from '../left-panel';
import { AlertBar } from './alert-bar';
import { noticeText, saveErrorText } from './errors';
import type { EditorSession, Session } from './use-editor-session';

/**
 * G-29: where the focus goes from a closed bar, the first of these on the screen: the row of the open schema, the
 * back button of the contracts view, the first row, "+".
 */
const AFTER_BAR = [
  '[data-testid="schema-item"][data-active="true"] button',
  '[data-testid="contracts-view"] [data-focus="back"]',
  '[data-testid="schema-item"] button',
  '[data-testid="create-schema"]',
];

function focusAfterBar() {
  for (const selector of AFTER_BAR) {
    const target = document.querySelector<HTMLElement>(selector);
    if (target) return target.focus();
  }
}

/** A warning bar with long names wrapped. Gone with the focus inside it, closed or not, it hands the focus on. */
export function WarningBar({
  children,
  actions,
  onDismiss,
}: {
  children: ReactNode;
  actions?: ReactNode;
  onDismiss(): void;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={(el) => {
        ref.current = el;
        // the cleanup runs before the node is taken out: the focus is still in it (G-46)
        return () => {
          if (!el?.contains(document.activeElement)) return;
          const alive = screenOf(el);
          setTimeout(() => {
            if (alive() && document.activeElement === document.body) focusAfterBar();
          }, 0);
        };
      }}
    >
      <Notice
        view="bar"
        tone="warning"
        className="[overflow-wrap:anywhere]"
        actions={actions}
        onDismiss={() => {
          if (ref.current?.contains(document.activeElement)) focusAfterBar();
          onDismiss();
        }}
        dismissLabel={t('editor.screen.dismiss')}
      >
        {children}
      </Notice>
    </div>
  );
}

/** The bar of a lost schema, the last of `ProjectBars` (SSD-835): made above the views, shown in any of them. */
export const LostSchemaBar = createContext<ReactNode>(null);

const SharedFiles = createContext<{ files: readonly SharedFile[]; close(file: SharedFile): void }>({
  files: [],
  close: () => {},
});

/**
 * Keeps what `openProject` told about shared schema files while the project is on the screen, whatever is open in
 * it: no other message replaces these bars, and a closed one does not come back (SSD-796).
 */
export function SharedFilesProvider({
  initial = [],
  children,
}: {
  initial?: readonly SharedFile[];
  children: ReactNode;
}) {
  const [files, setFiles] = useState(initial);
  const close = (closed: SharedFile) => setFiles((all) => all.filter((file) => file !== closed));
  return <SharedFiles value={{ files, close }}>{children}</SharedFiles>;
}

function SharedFileBars() {
  const { t } = useTranslation();
  const { files, close } = useContext(SharedFiles);
  return files.map((shared) => (
    <WarningBar key={shared.file} onDismiss={() => close(shared)}>
      {t('editor.screen.alerts.sharedFile', {
        file: shared.file,
        kept: shared.kept,
        names: shared.removed.join(', '),
      })}
    </WarningBar>
  ));
}

/** A store lives from one opening of a schema to the next: a bar closed for it stays closed that long (SSD-910). */
const closedLimitBars = new WeakSet<EditorStore>();

function SheetLimitBar({ store }: { store: EditorStore }) {
  const { t } = useTranslation();
  // the number, not the layout: drawn again only when the number changes
  const count = useBeyondLimit(store);
  const [, redraw] = useReducer((times: number) => times + 1, 0);
  if (count === 0 || closedLimitBars.has(store)) return null;
  return (
    <WarningBar
      onDismiss={() => {
        closedLimitBars.add(store);
        redraw();
      }}
    >
      {t('editor.screen.alerts.beyondLimit', { count })}
    </WarningBar>
  );
}

/**
 * The bars that stand above every other message, with a schema open or not. A new one is a line here, top to
 * bottom: shared file, links of Note, extra records, sheet limit, lost schema (SSD-835, SSD-186, SSD-198).
 */
export function ProjectBars({ store }: { store?: EditorStore }) {
  return (
    <>
      <SharedFileBars />
      {store ? <SheetLimitBar store={store} /> : null}
      {useContext(LostSchemaBar)}
    </>
  );
}

/**
 * The bars above the centre, the same in both views: the notice of the screen, the one-time message about the
 * copy of the contracts file (С-21: a warning, not an error) and the failed write (С-04, С-05).
 */
export function FrameAlerts({ model, session }: { model: EditorSession; session: Session }) {
  const { t } = useTranslation();
  const { persistence } = session;
  const { notice, report } = model;
  const saveState = useSyncExternalStore(persistence.subscribe, () => persistence.status);
  const saveError = useSyncExternalStore(persistence.subscribe, () => persistence.lastError);
  // Both files failed: the text of the schema covers it. Only the contracts were refused: their own text.
  const contractsRefused = useSyncExternalStore(
    persistence.subscribe,
    // strictly true: a stand-in without the field gets the text of the schema
    () => persistence.contractsRefused === true,
  );
  let saveText = saveErrorText(t, saveError);
  if (contractsRefused) {
    const reason = errorReason(t, saveError);
    saveText = `${t('contracts.saveFailed')}${reason === '' ? '' : ` ${reason}`}`;
  }
  return (
    <>
      <ProjectBars store={session.store} />
      {notice?.kind === 'contractsAside' || notice?.kind === 'contractsStartedOver' ? (
        <Notice
          view="bar"
          tone="warning"
          onDismiss={() => report(null)}
          dismissLabel={t('editor.screen.dismiss')}
        >
          {noticeText(t, notice)}
        </Notice>
      ) : notice ? (
        <AlertBar message={noticeText(t, notice)} onDismiss={() => report(null)} />
      ) : null}
      {saveState === 'error' ? <AlertBar message={saveText} /> : null}
    </>
  );
}
