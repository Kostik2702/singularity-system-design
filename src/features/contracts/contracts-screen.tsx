import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import type { ContractsBlock } from '../../editor';
import { ensureContractsNamespace } from '../../i18n';
import { getEdgeType } from '../../model/registry';
import { Button } from '../../ui/components/button';
import { Icon } from '../../ui/components/icon';
import { IconButton } from '../../ui/components/icon-button';
import { Tag } from '../../ui/components/tag';
import { BlockedPanel } from './blocked-panel';
import { ContractDetail } from './contract-detail';
import { rowTitle } from './contract-row';
import { ContractList } from './contract-list';
import { LoadingPlaceholder } from './loading-placeholder';
import { rolesOf } from './roles';
import { buildListModel, type ListRow } from './rows';
import { SidesHeader } from './sides-header';
import {
  selectionKey,
  useBlock,
  useContractsSlice,
  usePhaseKind,
  useSchemaName,
  type SliceEdge,
} from './slice';
import type { ContractsFrameParts, ContractsScreenProps, TrailItem } from './types';
import { useAnnouncer } from './use-announcer';
import { useT, type T } from './use-t';

type Level = 'list' | 'detail';
interface Nav {
  key: string;
  level: Level;
  rowKey: string | null;
}
type Target =
  { k: 'row'; key: string } | { k: 'first' | 'detail' | 'panel' | 'retry' | 'startOver' | 'back' };

const FOCUSABLE_FIELD =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="combobox"], [role="textbox"]';

/** Esc не уводит из поля ввода, открытого выпадающего списка и диалога (FR-24, S-03.5, S-19.2). */
function escapeBelongsElsewhere(event: KeyboardEvent): boolean {
  if (event.defaultPrevented) return true;
  const target = event.target;
  if (target instanceof Element && target.closest(FOCUSABLE_FIELD) !== null) return true;
  return document.querySelector('[role="dialog"], [role="listbox"]') !== null;
}

function findTarget(root: HTMLElement, target: Target): HTMLElement | null {
  const one = (selector: string) => root.querySelector<HTMLElement>(selector);
  switch (target.k) {
    case 'row':
      return (
        [...root.querySelectorAll<HTMLElement>('[data-row-key]')].find(
          (el) => el.dataset['rowKey'] === target.key,
        ) ?? null
      );
    case 'first':
      return one('[data-row-key]') ?? one('[data-focus="empty"]');
    default:
      return one(`[data-focus="${target.k}"]`);
  }
}

function useNamespace(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    void ensureContractsNamespace().then(() => {
      if (alive) setReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);
  return ready;
}

/** Вид контрактов (7.6): ленивая точка входа; строки читаются после загрузки пространства `contracts`. */
export function ContractsScreen(props: ContractsScreenProps): ReactElement {
  const ready = useNamespace();
  if (!ready) return <>{props.renderFrame({ trail: [], content: null })}</>;
  return <LoadedScreen {...props} />;
}

function edgeLabel(edge: SliceEdge): string {
  return `${edge.from.name} → ${edge.to.name} · ${getEdgeType(edge.type).label}`;
}

function LoadedScreen({
  store,
  selection,
  onSelectionChange,
  onExit,
  onRetry,
  onStartOver,
  schemaNameOf,
  renderFrame,
}: ContractsScreenProps): ReactNode {
  const t = useT();
  const slice = useContractsSlice(store, selection);
  const phase = usePhaseKind(store);
  const block = useBlock(store);
  const schemaName = useSchemaName(store);
  const { announcement, announce } = useAnnouncer();
  const model = useMemo(() => buildListModel(slice), [slice]);

  const selKey = selectionKey(selection);
  const [nav, setNav] = useState<Nav>({ key: selKey, level: 'list', rowKey: null });
  const current: Nav = nav.key === selKey ? nav : { key: selKey, level: 'list', rowKey: null };
  const row =
    current.level === 'detail' && model !== null
      ? model.rows.find((r) => r.key === current.rowKey)
      : undefined;
  const level: Level = row === undefined ? 'list' : 'detail';
  const vanished =
    current.level === 'detail' && phase === 'ready' && model !== null && row === undefined;
  const [deletedCount, setDeletedCount] = useState(0);
  if (vanished) {
    // FR-27: открытый контракт исчез; сброс уровня и сигнал объявлению - в самой отрисовке, до фиксации.
    setNav({ key: selKey, level: 'list', rowKey: null });
    setDeletedCount((n) => n + 1);
  }

  const [retryFrom, setRetryFrom] = useState<{ block: ContractsBlock | null } | null>(null);
  const [startFailed, setStartFailed] = useState(false);
  const [lastBlock, setLastBlock] = useState<ContractsBlock | null>(block);
  if (block !== null && block !== lastBlock) setLastBlock(block);
  const retrying =
    retryFrom !== null && phase !== 'ready' && !(phase === 'blocked' && block !== retryFrom.block);

  const rootRef = useRef<HTMLDivElement>(null);
  const [focusReq, setFocusReq] = useState<{ target: Target; n: number } | null>({
    target: { k: phase === 'ready' ? 'first' : phase === 'blocked' ? 'panel' : 'back' },
    n: 1,
  });
  const requestFocus = (target: Target) => setFocusReq((r) => ({ target, n: (r?.n ?? 0) + 1 }));
  const focusNow = (target: Target) => {
    const root = rootRef.current;
    const el = root === null ? null : findTarget(root, target);
    el?.focus();
    el?.scrollIntoView?.({ block: 'nearest' });
  };
  const appliedFocus = useRef(0);
  const skipList = useRef(false);
  const handledBlock = useRef<ContractsBlock | null>(null);
  const prevPhase = useRef(phase);

  const open = (next: Nav) => {
    setNav(next);
    requestFocus({ k: 'detail' });
  };
  const toList = () => {
    requestFocus(row === undefined ? { k: 'first' } : { k: 'row', key: row.key });
    setNav({ key: selKey, level: 'list', rowKey: null });
  };
  const back = () => (level === 'detail' ? toList() : onExit());
  const backEvent = useEffectEvent(back);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || escapeBelongsElsewhere(event)) return;
      event.preventDefault();
      backEvent();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // FR-27: объявление «Контракт удалён»; объявление списка в этот раз пропускается.
  useEffect(() => {
    if (deletedCount === 0) return;
    announce(t('announce.deleted'));
    skipList.current = true;
    focusNow({ k: 'first' });
  }, [deletedCount, announce, t]);

  const entered = useEffectEvent(() => {
    if (phase !== 'ready' || model === null) return;
    if (skipList.current) {
      skipList.current = false;
      return;
    }
    if (row !== undefined) announce(t('announce.detail', { title: rowTitle(row, t) }));
    else {
      const count = model.rows.length;
      announce(t(model.kind === 'edge' ? 'announce.list' : 'announce.listMessages', { count }));
    }
  });
  useEffect(() => {
    entered();
  }, [phase, level, row?.key, selKey]);

  // Фаза сменилась: фокус по FR-119 и ux.md §2.5, если человек его не сдвинул (или идёт «Повторить»).
  useEffect(() => {
    const was = prevPhase.current;
    prevPhase.current = phase;
    if (was === phase) return;
    const active = document.activeElement;
    const untouched =
      active === null ||
      active === document.body ||
      (active instanceof HTMLElement && active.dataset['focus'] === 'back') ||
      retryFrom !== null;
    if (!untouched) return;
    if (phase === 'ready') focusNow({ k: 'first' });
    else if (phase === 'blocked') focusNow({ k: retryFrom !== null ? 'retry' : 'panel' });
  }, [phase, retryFrom]);

  // «Повторить» кончилось той же или другой причиной (ux.md §2.5).
  useEffect(() => {
    if (retryFrom === null || phase !== 'blocked' || block === retryFrom.block) return;
    if (handledBlock.current === block) return;
    handledBlock.current = block;
    announce(t('announce.stillBlocked'));
    focusNow({ k: 'retry' });
  }, [phase, block, retryFrom, announce, t]);

  useEffect(() => {
    const root = rootRef.current;
    if (focusReq === null || root === null || appliedFocus.current >= focusReq.n) return;
    const el = findTarget(root, focusReq.target);
    if (el === null) return;
    appliedFocus.current = focusReq.n;
    el.focus();
    el.scrollIntoView?.({ block: 'nearest' });
  });

  const first = slice.edges[0];
  const rowEdge = (r: ListRow) => slice.edges.find((e) => e.id === r.edgeId) ?? first;

  const openRow = (r: ListRow) => open({ key: selKey, level: 'detail', rowKey: r.key });
  const openEdge = (edgeId: string) => onSelectionChange({ kind: 'edge', edgeId });

  const doRetry = () => {
    setStartFailed(false);
    setRetryFrom({ block });
    onRetry();
  };
  const doStartOver = async () => {
    setStartFailed(false);
    const done = await onStartOver();
    if (done !== null) {
      announce(
        done.copy === null
          ? t('announce.startedOver')
          : t('announce.startedOverBackup', { backup: done.copy.split('/').pop() }),
      );
      requestFocus({ k: 'first' });
    } else {
      setStartFailed(true);
      requestFocus({ k: 'startOver' });
    }
  };

  const trail: TrailItem[] = [{ label: schemaName, onActivate: onExit }];
  if (first !== undefined) {
    const label =
      slice.selection.kind === 'chain' && slice.edges[1] !== undefined && slice.queue !== null
        ? t('trail.chain', {
            a: (first.from.id === slice.queue.id ? first.to : first.from).name,
            b: (slice.edges[1].from.id === slice.queue.id ? slice.edges[1].to : slice.edges[1].from)
              .name,
            queue: slice.queue.name,
          })
        : edgeLabel(first);
    trail.push(level === 'detail' ? { label, onActivate: toList } : { label });
    if (row !== undefined) trail.push({ label: rowTitle(row, t) });
  }

  const index = model !== null && row !== undefined ? model.rows.indexOf(row) : -1;
  const step = (delta: number) => {
    const next = model?.rows[index + delta];
    if (next !== undefined) open({ key: selKey, level: 'detail', rowKey: next.key });
  };

  const body = bodyOf();
  function bodyOf(): ReactNode {
    const shown = block ?? lastBlock;
    if (phase === 'blocked' || (retrying && shown !== null)) {
      return shown === null ? null : (
        <BlockedPanel
          block={shown}
          schemaName={schemaName}
          ownerName={
            shown.code === 'foreign' || shown.code === 'conflict'
              ? schemaNameOf?.(shown.ownerId)
              : undefined
          }
          retrying={retrying}
          startFailed={startFailed}
          t={t}
          onRetry={doRetry}
          onStartOver={doStartOver}
          onExit={onExit}
        />
      );
    }
    if (phase !== 'ready') return <LoadingPlaceholder t={t} />;
    if (model === null || first === undefined) return null;
    if (row !== undefined) {
      const edge = rowEdge(row)!;
      const roles =
        model.kind === 'chain' ? ['participant', 'queue', 'participant'] : [...rolesOf(edge)];
      const peerEdge =
        row.peer === null ? null : slice.edges.find((e) => e.id === row.peer!.edgeId);
      const openOnEdge =
        model.kind === 'chain' && slice.queue !== null
          ? slice.edges.map((e) => {
              const other = e.from.id === slice.queue!.id ? e.to : e.from;
              const target = e.id === row.edgeId ? row.contractId : (row.peer?.contractId ?? '');
              return {
                key: e.id,
                label: t('openOnEdge', {
                  from: e.from.id === slice.queue!.id ? slice.queue!.name : other.name,
                  to: e.to.id === slice.queue!.id ? slice.queue!.name : other.name,
                }),
                open: () => {
                  open({
                    key: selectionKey({ kind: 'edge', edgeId: e.id }),
                    level: 'detail',
                    rowKey: `${e.id}/${target}`,
                  });
                  onSelectionChange({ kind: 'edge', edgeId: e.id });
                },
              };
            })
          : undefined;
      void peerEdge;
      return (
        <ContractDetail
          row={row}
          edge={edge}
          lanes={row.lanes.map((end, i) => ({ end, role: roles[i] ?? 'participant' }))}
          onOpenOnEdge={openOnEdge}
          t={t}
        />
      );
    }
    return (
      <ContractList
        model={model}
        edges={slice.edges}
        queueName={slice.queue?.name ?? ''}
        t={t}
        onOpen={openRow}
        onOpenEdge={openEdge}
      />
    );
  }

  const content = (
    <div ref={rootRef} className="min-h-0 flex-1 overflow-auto bg-canvas p-5">
      <div
        data-testid="contracts-view"
        data-level={level}
        data-phase={phase}
        className="mx-auto flex w-full max-w-240 flex-col gap-3 rounded-lg border border-border bg-panel p-4"
      >
        <ActionRow
          level={level}
          t={t}
          readOnly={slice.selection.kind === 'chain'}
          position={
            model !== null && row !== undefined
              ? { index: index + 1, total: model.rows.length }
              : null
          }
          onBack={back}
          onPrev={() => step(-1)}
          onNext={() => step(1)}
        />
        {level === 'list' ? <SidesHeader edges={slice.edges} queue={slice.queue} t={t} /> : null}
        <div
          aria-busy={phase === 'loading' || phase === 'unloaded' ? true : undefined}
          className="flex flex-col gap-3"
        >
          {body}
        </div>
      </div>
    </div>
  );
  const parts: ContractsFrameParts = {
    trail,
    content,
    status:
      announcement === null ? null : (
        <span key={announcement.id} data-testid="contracts-announcement">
          {announcement.text}
        </span>
      ),
  };
  return renderFrame(parts);
}

function ActionRow({
  level,
  t,
  readOnly,
  position,
  onBack,
  onPrev,
  onNext,
}: {
  level: Level;
  t: T;
  readOnly: boolean;
  position: { index: number; total: number } | null;
  onBack: () => void;
  onPrev: () => void;
  onNext: () => void;
}) {
  return (
    <div className="sticky top-0 z-10 -mx-4 -mt-4 flex items-center gap-2 rounded-t-lg border-b border-border bg-panel px-4 py-2">
      <Button variant="quiet" data-focus="back" onClick={onBack}>
        <Icon name="arrow-left" size="sm" />
        {t(level === 'detail' ? 'backToList' : 'backToSchema')}
      </Button>
      {position === null ? null : (
        <div className="flex items-center gap-1">
          <IconButton
            icon="chevron-left"
            aria-label={t('prev')}
            disabled={position.index <= 1}
            onClick={onPrev}
          />
          <span className="text-caption text-muted">
            {t('position', { index: position.index, total: position.total })}
          </span>
          <IconButton
            icon="chevron-right"
            aria-label={t('next')}
            disabled={position.index >= position.total}
            onClick={onNext}
          />
        </div>
      )}
      <div className="flex-1" />
      {readOnly ? <Tag>{t('readOnly')}</Tag> : null}
    </div>
  );
}
