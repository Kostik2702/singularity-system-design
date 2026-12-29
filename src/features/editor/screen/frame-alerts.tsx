import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from 'react';
import { useBeyondLimit } from '../../../canvas';
import type { EditorStore } from '../../../common/types/editor/store';
import type { EditorSession } from '../../../common/types/features/editor/editor-session';
import type { Session } from '../../../common/types/features/editor/project-session';
import type {
  OpeningRemoval,
  EditorNotice as ScreenNotice,
} from '../../../common/types/features/editor/screen-notices';
import type { SharedSchemaFile } from '../../../common/types/storage/project';
import { useTranslation } from '../../../i18n';
import { Notice } from '../../../ui/components/notice';
import { errorReason } from '../../app-context';
import { screenOf } from '../left-panel';
import { AlertBar } from './alert-bar';
import { noticeText, saveErrorText } from './errors';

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

    if (target) {
      return target.focus();
    }
  }
}

/** Told by a bar that has just appeared, or has got a new message; nothing to do outside the area. */
const ShowBar = createContext<(bar: HTMLElement) => void>(() => {});

function useShowNewBar(bar: RefObject<HTMLDivElement | null>, message?: ScreenNotice) {
  const show = useContext(ShowBar);

  useLayoutEffect(() => {
    if (bar.current) {
      show(bar.current);
    }
  }, [show, bar, message]);
}

/**
 * The yellow bars, with a scroll of their own: the sheet and the red bars below stay on the screen (SSD-914).
 * 31.7vh, not a third: the edge then cuts a line of text more often, which shows that there is more (G-7). The
 * scroll padding keeps the focus ring of a close button that Tab scrolled to inside the box.
 */
function BarArea({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  // FR-6: the area goes to the start of the new bar, but not from under the focus (G-9). Not `scrollIntoView`:
  // that one moves the page too. The bars that are there from the start run their effect before React sets the
  // ref of the box, so they do not scroll it.
  const show = useCallback((bar: HTMLElement) => {
    const area = box.current;

    if (!area || area.contains(document.activeElement)) {
      return;
    }

    area.scrollTop += bar.getBoundingClientRect().top - area.getBoundingClientRect().top;
  }, []);

  return (
    <ShowBar value={show}>
      <div
        ref={box}
        data-testid="warning-bars"
        className="max-h-[31.7vh] scroll-py-1.5 overflow-y-auto overscroll-contain"
      >
        {children}
      </div>
    </ShowBar>
  );
}

/** A warning bar. Gone with the focus inside it, closed or not, it hands the focus on. */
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

  useShowNewBar(ref);

  return (
    <div
      ref={(el) => {
        ref.current = el;

        // the cleanup runs before the node is taken out: the focus is still in it (G-46)
        return () => {
          if (!el?.contains(document.activeElement)) {
            return;
          }

          const alive = screenOf(el);

          setTimeout(() => {
            if (alive() && document.activeElement === document.body) {
              focusAfterBar();
            }
          }, 0);
        };
      }}
    >
      <Notice
        view="bar"
        tone="warning"
        actions={actions}
        onDismiss={() => {
          if (ref.current?.contains(document.activeElement)) {
            focusAfterBar();
          }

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

const SharedFiles = createContext<{
  files: readonly SharedSchemaFile[];
  close(file: SharedSchemaFile): void;
}>({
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
  initial?: readonly SharedSchemaFile[];
  children: ReactNode;
}) {
  const [files, setFiles] = useState(initial);
  const close = (closed: SharedSchemaFile) =>
    setFiles((all) => all.filter((file) => file !== closed));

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
function StoreBar({
  store,
  closed,
  children,
}: {
  store: EditorStore;
  closed: WeakSet<EditorStore>;
  children: ReactNode;
}) {
  const [, redraw] = useReducer((times: number) => times + 1, 0);

  if (closed.has(store)) {
    return null;
  }

  return (
    <WarningBar
      onDismiss={() => {
        closed.add(store);
        redraw();
      }}
    >
      {children}
    </WarningBar>
  );
}

/** What the opening of a schema left out, top to bottom: the loss of content above that of places (SSD-186). */
const openingBars: readonly { kind: OpeningRemoval; closed: WeakSet<EditorStore> }[] = [
  { kind: 'noteEdgesDropped', closed: new WeakSet() },
  { kind: 'orphanLayout', closed: new WeakSet() },
];

function OpeningBars({ store, opened }: { store: EditorStore; opened: Session['opened'] }) {
  const { t } = useTranslation();

  return openingBars.map(({ kind, closed }) => {
    const count = opened?.[kind] ?? 0;

    return count > 0 ? (
      <StoreBar key={kind} store={store} closed={closed}>
        {noticeText(t, { kind, count })}
      </StoreBar>
    ) : null;
  });
}

const closedLimitBars = new WeakSet<EditorStore>();

function SheetLimitBar({ store }: { store: EditorStore }) {
  const { t } = useTranslation();
  // the number, not the layout: drawn again only when the number changes
  const count = useBeyondLimit(store);

  if (count === 0) {
    return null;
  }

  return (
    <StoreBar store={store} closed={closedLimitBars}>
      {t('editor.screen.alerts.beyondLimit', { count })}
    </StoreBar>
  );
}

/**
 * The bars that stand above every other message, with a schema open or not, all yellow and in one area. A new one
 * is a line here, top to bottom: shared file, links of Note, extra records, sheet limit, lost schema (SSD-835,
 * SSD-186, SSD-198); `children` stand last.
 */
export function ProjectBars({
  store,
  opened,
  children,
}: {
  store?: EditorStore;
  opened?: Session['opened'];
  children?: ReactNode;
}) {
  const lost = useContext(LostSchemaBar);

  return (
    <BarArea>
      <SharedFileBars />
      {store ? <OpeningBars store={store} opened={opened} /> : null}
      {store ? <SheetLimitBar store={store} /> : null}
      {lost}
      {children}
    </BarArea>
  );
}

/**
 * A notice of the screen that is a warning, not an error: the one-time message about the copy of the contracts file
 * (С-21) or about a kept file (SSD-790); a new one can take the place of the old.
 */
export function NoticeBar({ notice, onDismiss }: { notice: ScreenNotice; onDismiss(): void }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);

  useShowNewBar(ref, notice);

  return (
    <div ref={ref}>
      <Notice
        view="bar"
        tone="warning"
        onDismiss={onDismiss}
        dismissLabel={t('editor.screen.dismiss')}
      >
        {noticeText(t, notice)}
      </Notice>
    </div>
  );
}

/**
 * The bars above the centre, the same in both views: the yellow area, then the red bars, which do not scroll: the
 * notice of the screen and the failed write (С-04, С-05).
 */
export function FrameAlerts({ model, session }: { model: EditorSession; session: Session }) {
  const { t } = useTranslation();
  const { persistence } = session;
  const { notice, report } = model;
  const saveState = useSyncExternalStore(persistence.subscribe, () => persistence.status);
  const saveError = useSyncExternalStore(persistence.subscribe, () => persistence.lastError);
  // Both files failed: the text of the schema covers it. Only the contracts were refused: their own text.
  // A stand-in without `failure` gets the text of the schema.
  const failure = useSyncExternalStore(persistence.subscribe, () => persistence.failure);
  const shownError = failure?.error ?? saveError;
  let saveText = saveErrorText(t, shownError);

  if (failure?.contracts) {
    const reason = errorReason(t, shownError);

    saveText = `${t('contracts.saveFailed')}${reason === '' ? '' : ` ${reason}`}`;
  }

  // a warning, not an error: it stands with the other yellow bars
  const warning =
    notice?.kind === 'contractsAside' ||
    notice?.kind === 'contractsStartedOver' ||
    notice?.kind === 'deletedFileKept'
      ? notice
      : null;

  return (
    <>
      <ProjectBars store={session.store} opened={session.opened}>
        {warning ? <NoticeBar notice={warning} onDismiss={() => report(null)} /> : null}
      </ProjectBars>
      {notice && !warning ? (
        <AlertBar message={noticeText(t, notice)} onDismiss={() => report(null)} />
      ) : null}
      {saveState === 'error' ? <AlertBar message={saveText} /> : null}
    </>
  );
}
