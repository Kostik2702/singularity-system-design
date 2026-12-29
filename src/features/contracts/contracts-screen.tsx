import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { ProjectOpError } from '../app-context';
import type { ContractsBlock } from '../../editor';
import type { ProjectError } from '../../storage/projects';
import { CONTRACTS_NS, ensureContractsNamespace, i18n } from '../../i18n';
import type { ContractFormKey } from '../../model';
import { edgeArrow, getEdgeType } from '../../model/registry';
import { Button } from '../../ui/components/button';
import { Icon } from '../../ui/components/icon';
import { IconButton } from '../../ui/components/icon-button';
import { Tag } from '../../ui/components/tag';
import { BlockedPanel } from './blocked-panel';
import { ContractDetail } from './contract-detail';
import { EditorHost } from './contract-editor';
import { useDraftFlushTriggers } from './draft-flush';
import {
  backTarget,
  escapeBelongsElsewhere,
  findTarget,
  listPlaces,
  placeAmong,
  returnToList,
  type ListPlaces,
  type Target,
} from './focus';
import { useHeldEnterGuard } from './held-enter';
import { rowTitle, type RowActions } from './contract-row';
import { ContractList } from './contract-list';
import { PickDialog } from './pick-dialog';
import { LoadingPlaceholder } from './loading-placeholder';
import { rolesOf } from './roles';
import {
  buildDetailModel,
  buildListModel,
  filterModel,
  hasOwnId,
  isAddressable,
  type ListGroup,
  type ListModel,
  type ListRow,
} from './rows';
import { SidesHeader } from './sides-header';
import {
  selectionKey,
  useBlock,
  useContractsSlice,
  usePhaseKind,
  useSchemaName,
  type PhaseKind,
  type SliceEdge,
} from './slice';
import { StatusLine, useLostFocus, useStandingAction, useStepsHeard } from './status-line';
import type { ContractsFrameParts, ContractsScreenProps, TrailItem } from './types';
import { useAnnouncer } from './use-announcer';
import { useEditActions } from './use-edit-actions';
import { useT, type T } from './use-t';

type Level = 'list' | 'detail';
interface Nav {
  key: string;
  level: Level;
  rowKey: string | null;
  /** Деталь открыта в режиме правки (FR-22). */
  editing: boolean;
}
/** Список под набранным фильтром; один и для отрисовки, и для выбора строки после удаления. */
const filtered = (model: ListModel, filter: string | null, untitled: string): ListModel =>
  filter !== null && filter.trim() !== '' ? filterModel(model, filter, untitled) : model;

/** Куда встаёт фокус, когда вид открылся. */
function initialFocus(phase: PhaseKind): Target {
  if (phase === 'ready') {
    return { k: 'first' };
  }

  if (phase === 'blocked') {
    return { k: 'panel' };
  }

  return { k: 'back' };
}

/** Ключ строки на той связи, как у `rowKeyOf`: повтор id различается местом. */
function rowKeyOnEdge(row: ListRow, edgeId: string): string {
  if (edgeId === row.edgeId) {
    return row.key;
  }

  const peer = row.peer;

  if (peer?.index === undefined) {
    return `${edgeId}/${peer?.contractId ?? ''}`;
  }

  return `${edgeId}#${peer.index}`;
}

function useNamespace(): boolean {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    const show = () => {
      if (alive) {
        setReady(true);
      }
    };

    ensureContractsNamespace().then(show, (reason: unknown) => {
      console.error(`Contracts translation "${i18n.language}" is not loaded`, reason);

      // the English strings stand in for the file that did not come (SSD-900); without them the view stays empty
      if (i18n.hasResourceBundle('en', CONTRACTS_NS)) {
        show();
      }
    });

    return () => {
      alive = false;
    };
  }, []);

  return ready;
}

type ScreenProps = ContractsScreenProps & {
  /** True while the history must not move: "Undo" of an announcement does nothing then. */
  historyHeld?(): boolean;
  /** A step of the history the reader is to hear about (FR-5); a new `id` is a new step. */
  step?: { id: number; text: string } | null;
  /** "Undo" of an announcement ran a step on these edges; the answer comes back as `step`. */
  onStep?(kind: 'undo' | 'redo', edgeIds: readonly string[]): void;
};

/** Вид контрактов (7.6): ленивая точка входа; строки читаются после загрузки пространства `contracts`. */
export function ContractsScreen(props: ScreenProps): ReactElement {
  const ready = useNamespace();

  useHeldEnterGuard();

  // Без текста: ключ `contracts.loading` лежит в ещё не загруженном пространстве, а первые 150 мс место пустое (ux.md:208).
  if (!ready) {
    return (
      <>
        {props.renderFrame({
          trail: [],
          level: 'list',
          content: (
            <div
              data-testid="contracts-pending"
              aria-busy="true"
              className="min-h-0 flex-1 bg-canvas"
            />
          ),
        })}
      </>
    );
  }

  return <LoadedScreen {...props} />;
}

function edgeLabel(edge: SliceEdge): string {
  return `${edge.from.name} ${edgeArrow(edge.type)} ${edge.to.name} · ${getEdgeType(edge.type).label}`;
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
  historyHeld,
  step: said,
  onStep,
}: ScreenProps): ReactNode {
  const t = useT();
  const slice = useContractsSlice(store, selection);
  const phase = usePhaseKind(store);
  const block = useBlock(store);
  // SSD-872: the record of the project names the open schema, as in the top bar; a rename leaves the document as it was
  const documentName = useSchemaName(store);
  const schemaName = schemaNameOf?.(store.getState().schema.id) ?? documentName;
  const { announcement, announce, dismiss, last, spoken } = useAnnouncer();

  useDraftFlushTriggers();
  const edit = useEditActions(store, slice, t, announce, historyHeld);
  const [picking, setPicking] = useState(false);
  const [filterState, setFilterState] = useState<{ key: string; text: string }>({
    key: '',
    text: '',
  });

  const selKey = selectionKey(selection);
  const typed = filterState.key === selKey ? filterState.text : '';
  const [nav, setNav] = useState<Nav>({ key: selKey, level: 'list', rowKey: null, editing: false });
  const current: Nav =
    nav.key === selKey ? nav : { key: selKey, level: 'list', rowKey: null, editing: false };
  // Список строится на уровне списка, на детали - только открытая строка и порядок ключей: набор в поле большого
  // контракта не описывает заново сотни соседей (NFR-06).
  const atList = current.level === 'list';
  const listing = useMemo(() => (atList ? buildListModel(slice) : null), [slice, atList]);
  const detail = useMemo(
    () => (atList ? null : buildDetailModel(slice, current.rowKey ?? '')),
    [slice, atList, current.rowKey],
  );
  const loaded = listing !== null || detail !== null;
  const kind = listing?.kind ?? detail?.kind;
  const total = listing?.rows.length ?? detail?.keys.length ?? 0;
  const row = detail?.row;
  const level: Level = row === undefined ? 'list' : 'detail';
  const vanished =
    current.level === 'detail' && phase === 'ready' && detail !== null && row === undefined;
  const [deletedCount, setDeletedCount] = useState(0);

  if (vanished) {
    // FR-27: открытый контракт исчез; сброс уровня и сигнал объявлению - в самой отрисовке, до фиксации.
    setNav({ key: selKey, level: 'list', rowKey: null, editing: false });
    setDeletedCount((n) => n + 1);
  }

  const [retryFrom, setRetryFrom] = useState<{ block: ContractsBlock | null } | null>(null);
  const [startFailed, setStartFailed] = useState(false);
  const [startRefusal, setStartRefusal] = useState<ProjectError | null>(null);
  const [lastBlock, setLastBlock] = useState<ContractsBlock | null>(block);

  if (block !== null && block !== lastBlock) {
    setLastBlock(block);
  }

  const retrying =
    retryFrom !== null && phase !== 'ready' && !(phase === 'blocked' && block !== retryFrom.block);

  const rootRef = useRef<HTMLDivElement>(null);
  const [focusReq, requestFocus] = useState<Target>(initialFocus(phase));
  const focusNow = (target: Target) => {
    const root = rootRef.current;
    const el = root === null ? null : findTarget(root, target);

    el?.focus();
    el?.scrollIntoView?.({ block: 'nearest' });
  };

  // FR-24: где стоял список выборки перед уходом в деталь
  const placesRef = useRef<(ListPlaces & { key: string }) | null>(null);
  const skipList = useRef(false);
  const handledBlock = useRef<ContractsBlock | null>(null);
  const prevPhase = useRef(phase);

  // FR-3: любой вход в правку просит первое обязательное поле, чтение - заголовок
  const open = (next: Nav, from?: string) => {
    // переходы внутри детали место списка не меняют
    if (level === 'list' && rootRef.current !== null) {
      placesRef.current = { key: selKey, ...listPlaces(rootRef.current, from) };
    }

    edit.clearJoined();
    setNav(next);
    requestFocus({ k: next.editing ? 'field' : 'detail' });
  };

  const toList = () => {
    edit.clearJoined();
    const target: Target = row === undefined ? { k: 'first' } : { k: 'row', key: row.key };

    requestFocus({ ...target, returns: true });
    setNav({ key: selKey, level: 'list', rowKey: null, editing: false });
  };

  const back = () => (level === 'detail' ? toList() : onExit());
  const backEvent = useEffectEvent(back);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || escapeBelongsElsewhere(event)) {
        return;
      }

      event.preventDefault();
      backEvent();
    };

    document.addEventListener('keydown', onKey);

    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // раньше следующего эффекта: «Контракт удалён» заменяет «Отменено» того же шага (SSD-808, G-13)
  useStepsHeard(said, announce);
  // FR-27: контракт исчез не кнопкой детали: «Контракт удалён» вместо объявления списка.
  // an effect event: a change of the language is not another deletion (SSD-900)
  const deleted = useEffectEvent(() => {
    skipList.current = true;
    announce(t('announce.deleted'));

    // исчезновение - не возврат: список с начала
    if (rootRef.current !== null) {
      rootRef.current.scrollTop = 0;
    }

    focusNow({ k: 'first' });
  });

  useEffect(() => {
    if (deletedCount > 0) {
      deleted();
    }
  }, [deletedCount]);

  // Номер последнего объявления на момент входа: всё, что объявлено позже, вход не затирает (SSD-808, G-22).
  const place = `${selKey}|${phase}|${level}|${row?.key ?? ''}`;
  const [entry, setEntry] = useState({ place: '', said: 0 });

  if (entry.place !== place) {
    setEntry({ place, said: last });
  }

  const entered = useEffectEvent(() => {
    if (phase !== 'ready' || !loaded) {
      return;
    }

    if (skipList.current) {
      skipList.current = false;

      return;
    }

    if (spoken() !== entry.said) {
      return;
    }

    if (row !== undefined) {
      announce(t('announce.detail', { title: rowTitle(row, t) }));
    } else {
      announce(t(kind === 'edge' ? 'announce.list' : 'announce.listMessages', { count: total }));
    }
  });

  useEffect(() => {
    entered();
  }, [entry]);

  // Фаза сменилась: фокус по FR-119 и ux.md §2.5, если человек его не сдвинул (или идёт «Повторить»).
  useEffect(() => {
    const was = prevPhase.current;

    prevPhase.current = phase;

    if (was === phase) {
      return;
    }

    const active = document.activeElement;
    const untouched =
      active === null ||
      active === document.body ||
      (active instanceof HTMLElement && active.dataset['focus'] === 'back') ||
      retryFrom !== null;

    if (!untouched) {
      return;
    }

    if (phase === 'ready') {
      focusNow({ k: 'first' });
    } else if (phase === 'blocked') {
      focusNow({ k: retryFrom !== null ? 'retry' : 'panel' });
    }
  }, [phase, retryFrom]);

  // «Повторить» кончилось той же или другой причиной (ux.md §2.5).
  useEffect(() => {
    if (retryFrom === null || phase !== 'blocked' || block === retryFrom.block) {
      return;
    }

    if (handledBlock.current === block) {
      return;
    }

    handledBlock.current = block;
    announce(t('announce.stillBlocked'));
    focusNow({ k: 'retry' });
  }, [phase, block, retryFrom, announce, t]);

  useStandingAction(store, announcement?.action, dismiss);

  // Запрос живёт одну отрисовку: цель, которая появится позже, увела бы фокус у печатающего (SSD-800).
  const requested = useEffectEvent(() => {
    const root = rootRef.current;

    if (focusReq.returns !== true || root === null) {
      return focusNow(focusReq);
    }

    const places = placesRef.current;

    // место другой выборки не переносится
    return returnToList(root, places?.key === selKey ? places : null, focusReq);
  });

  useEffect(() => requested(), [focusReq]);

  const first = slice.edges[0];
  const rowEdge = (r: ListRow) => slice.edges.find((e) => e.id === r.edgeId) ?? first;

  const openRow = (r: ListRow) =>
    open({ key: selKey, level: 'detail', rowKey: r.key, editing: false }, r.key);
  const openEdge = (edgeId: string) => onSelectionChange({ kind: 'edge', edgeId });

  const canEdit = phase === 'ready' && loaded && slice.selection.kind === 'edge';
  const addLabel = t(first?.queueEnd == null ? 'add' : 'addMessage');
  const openNew = (edgeId: string, contractId: string) => {
    open({ key: selKey, level: 'detail', rowKey: `${edgeId}/${contractId}`, editing: true });
  };

  const addNew = () => {
    if (!canEdit || first === undefined) {
      return;
    }

    if (first.queueEnd !== null) {
      setPicking(true);

      return;
    }

    const id = edit.addContract(first);

    if (id !== null) {
      openNew(first.id, id);
    }
  };

  const addMessage = (source: { edgeId: string; contractId: string } | null) => {
    setPicking(false);

    if (first === undefined) {
      return;
    }

    const id = edit.addMessage(first, source);

    if (id !== null) {
      openNew(first.id, id);
    }
  };

  const removeRow = (r: ListRow) => {
    if (!isAddressable(r)) {
      return;
    }

    if (listing !== null) {
      removeAt(r, listing);
    }
  };

  const removeOpen = () => {
    if (row === undefined || !isAddressable(row)) {
      return;
    }

    const all = buildListModel(slice);

    if (all === null || !removeAt(row, all)) {
      return;
    }

    // В список сразу, а не по исчезновению строки: при повторе id её ключ переходит ко второй записи (FR-2).
    skipList.current = true; // вход в список не затирает «Контракт удалён»
    requestFocus((target) => ({ ...target, returns: true })); // цель поставил `removeAt`
    setNav({ key: selKey, level: 'list', rowKey: null, editing: false });
  };

  // Одно правило для списка и детали (SSD-800, SSD-808): место, а не ключ соседа, - у повтора id ключ меняется.
  const removeAt = (r: ListRow, all: ListModel): boolean => {
    // `typed`, а не `filter`: при одной строке фильтр не действует, но и место тогда одно
    const at = placeAmong(all.rows, filtered(all, typed, t('untitled')).rows, r.key);
    const removed = edit.remove(rowEdge(r)!, r.contractId);

    if (removed) {
      requestFocus({ k: 'rowAt', at, key: r.key });
    }

    return removed;
  };

  const duplicateRow = (r: ListRow) => {
    const edge = rowEdge(r)!;
    const id = edit.duplicate(edge, r.contractId);

    if (id === null) {
      return;
    }

    // FR-126: деталь копии открывается в режиме правки и из строки списка, и из детали (в том числе из чтения);
    // копия контракта незнакомой формы правки не имеет.
    open(
      { key: selKey, level: 'detail', rowKey: `${edge.id}/${id}`, editing: r.read.known },
      r.key,
    );
  };

  const moveRow = (r: ListRow, group: ListGroup, delta: -1 | 1) => {
    const edge = rowEdge(r)!;
    const neighbour = group.rows[group.rows.indexOf(r) + delta];

    if (neighbour === undefined || neighbour.edgeId !== r.edgeId) {
      return;
    }

    // Сосед без id (SSD-659) и повтор id (SSD-674) по contractId запись не находят (повтор нашёл бы первую): их позиция - index.
    const to = isAddressable(neighbour)
      ? edge.contracts?.findIndex(
          (c) => (c as { id?: unknown } | null)?.id === neighbour.contractId,
        )
      : neighbour.index;

    if (to !== undefined && to >= 0) {
      edit.move(edge, r.contractId, to);
    }
  };

  const actionsOf = (r: ListRow, group: ListGroup): RowActions | undefined => {
    // Без собственного id (SSD-649, SSD-654) команды не находят запись: строка не предлагает никаких действий.
    if (!isAddressable(r)) {
      return undefined;
    }

    const at = group.rows.indexOf(r);

    return {
      onDuplicate: () => duplicateRow(r),
      onDelete: () => removeRow(r),
      ...(at > 0 ? { onUp: () => moveRow(r, group, -1) } : {}),
      ...(at < group.rows.length - 1 ? { onDown: () => moveRow(r, group, 1) } : {}),
    };
  };

  // null - поля фильтра нет, и фильтр не действует: снять его было бы нечем. Текст остаётся в состоянии (SSD-800).
  const filter = canEdit && total > 1 ? typed : null;
  const visible = listing === null ? null : filtered(listing, filter, t('untitled'));
  // FR-6: объявление исчезло вместе с кнопкой, на которой стоял фокус (SSD-808, G-12)
  const onFocusLost = useLostFocus((lost) => {
    if (level === 'detail') {
      return focusNow({ k: 'detail' });
    }

    focusNow(backTarget(visible?.rows ?? [], lost.restores));
  });

  const doRetry = () => {
    setStartFailed(false);
    setRetryFrom({ block });
    onRetry();
  };

  const doStartOver = async () => {
    setStartFailed(false);
    setStartRefusal(null);
    let done: Awaited<ReturnType<typeof onStartOver>>;

    try {
      done = await onStartOver(setStartRefusal);
    } catch (error) {
      // project.json is unreadable or of another project: the refusal's own text instead of "check the folder"
      // (SSD-715, SSD-799)
      const told = ['manifest_unreadable', 'project_mismatch'];

      if (!(error instanceof ProjectOpError) || !told.includes(error.projectError.code)) {
        throw error;
      }

      setStartRefusal(error.projectError);
      done = null;
    }

    if (done !== null) {
      announce(t('announce.startedOver'));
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

    if (row !== undefined) {
      trail.push({ label: rowTitle(row, t) });
    }
  }

  const index = detail !== null && row !== undefined ? detail.keys.indexOf(row.key) : -1;
  const step = (delta: number) => {
    const nextKey = detail?.keys[index + delta];

    if (nextKey !== undefined) {
      open({ key: selKey, level: 'detail', rowKey: nextKey, editing: current.editing });
    }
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
          startRefusal={startRefusal}
          t={t}
          onRetry={doRetry}
          onStartOver={doStartOver}
          onExit={onExit}
        />
      );
    }

    if (phase !== 'ready') {
      return <LoadingPlaceholder t={t} />;
    }

    if (!loaded || first === undefined) {
      return null;
    }

    if (row !== undefined) {
      const edge = rowEdge(row)!;
      const roles = kind === 'chain' ? ['participant', 'queue', 'participant'] : [...rolesOf(edge)];
      const peerEdge =
        row.peer === null ? null : slice.edges.find((e) => e.id === row.peer!.edgeId);
      const openOnEdge =
        kind === 'chain' && slice.queue !== null
          ? slice.edges.map((e) => {
              const other = e.from.id === slice.queue!.id ? e.to : e.from;
              const target = rowKeyOnEdge(row, e.id);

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
                    rowKey: target,
                    editing: false,
                  });
                  onSelectionChange({ kind: 'edge', edgeId: e.id });
                },
              };
            })
          : undefined;

      void peerEdge;
      const data = current.editing && canEdit ? edit.dataFor(row, edge) : null;

      return (
        <ContractDetail
          row={row}
          edge={edge}
          lanes={row.lanes.map((end, i) => ({ end, role: roles[i] ?? 'participant' }))}
          onOpenOnEdge={openOnEdge}
          {...(data === null
            ? {}
            : {
                editor: (
                  <EditorHost
                    data={data}
                    commandsFor={edit.commandsFor}
                    t={t}
                    form={data.raw['form'] as ContractFormKey}
                    missing={row.description.missing}
                  />
                ),
              })}
          t={t}
        />
      );
    }

    if (listing === null) {
      return null;
    }

    return (
      <ContractList
        model={visible ?? listing}
        edges={slice.edges}
        queueName={slice.queue?.name ?? ''}
        t={t}
        onOpen={openRow}
        onOpenEdge={openEdge}
        {...(canEdit
          ? {
              edit: {
                actionsOf,
                onAdd: addNew,
                addLabel,
                onDeleteRow: removeRow,
                filter,
                onFilter: (text: string) => setFilterState({ key: selKey, text }),
                total,
              },
            }
          : {})}
      />
    );
  }

  const content = (
    // relative: скрытые подписи sr-only отсчитываются от этой области, иначе они прокручивают всю страницу.
    <div ref={rootRef} className="relative min-h-0 flex-1 overflow-auto scroll-pt-12 bg-canvas p-5">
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
          edit={
            canEdit
              ? {
                  addLabel,
                  onAdd: addNew,
                  showAdd: total > 0,
                  editable: row !== undefined && row.read.known && !row.duplicateId,
                  hasRow: row !== undefined && !row.duplicateId,
                  hasId: row !== undefined && hasOwnId(row.read),
                  editing: current.editing,
                  onToggle: () => {
                    setNav({ ...current, editing: !current.editing });
                    requestFocus({ k: current.editing ? 'detail' : 'field' });
                  },
                  onDuplicate: () => (row === undefined ? undefined : duplicateRow(row)),
                  onDelete: removeOpen,
                }
              : undefined
          }
          position={row !== undefined ? { index: index + 1, total } : null}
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
        {picking && first !== undefined ? (
          <PickDialog
            groups={edit.pickable(first)}
            queueName={slice.queue?.name ?? ''}
            t={t}
            onConfirm={addMessage}
            onClose={() => setPicking(false)}
          />
        ) : null}
      </div>
    </div>
  );
  const parts: ContractsFrameParts = {
    trail,
    level,
    content,
    status:
      announcement === null ? null : (
        <StatusLine
          key={announcement.id}
          announcement={announcement}
          onRun={(act) => {
            const { undoScope } = store.getState();

            // кнопка в объявлении объявляет отмену так же, как верхняя панель, и один раз (G-15)
            if (act.run() && undoScope !== null && 'edges' in undoScope) {
              onStep?.('undo', undoScope.edges);
            }

            dismiss();
          }}
          onFocusLost={onFocusLost}
        />
      ),
  };

  return renderFrame(parts);
}

interface EditBar {
  addLabel: string;
  /** В пустом списке «Добавить» стоит в самом списке (FR-14). */
  showAdd: boolean;
  onAdd: () => void;
  /** «Изменить» есть только у контракта известной формы (FR-95). */
  editable: boolean;
  hasRow: boolean;
  /** Дублировать и удалить можно только контракт с id в файле (SSD-649). */
  hasId: boolean;
  editing: boolean;
  onToggle: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

/** Действия правки справа в ряду: на списке «Добавить», на детали - действия открытой строки. */
function editActions(level: Level, edit: EditBar | undefined, t: T): ReactNode {
  if (edit === undefined) {
    return null;
  }

  if (level === 'list') {
    if (!edit.showAdd) {
      return null;
    }

    return (
      <Button variant="primary" data-focus="add" onClick={edit.onAdd}>
        <Icon name="plus" size="sm" />
        {edit.addLabel}
      </Button>
    );
  }

  if (!edit.hasRow) {
    return null;
  }

  return (
    <div className="flex items-center gap-2">
      {edit.hasId ? (
        <>
          <Button onClick={edit.onDuplicate}>{t('duplicate')}</Button>
          <Button variant="danger" onClick={edit.onDelete}>
            {t('delete')}
          </Button>
        </>
      ) : null}
      {edit.editable ? (
        <Button variant="primary" data-focus="edit" onClick={edit.onToggle}>
          {t(edit.editing ? 'done' : 'edit')}
        </Button>
      ) : null}
    </div>
  );
}

function ActionRow({
  level,
  t,
  readOnly,
  edit,
  position,
  onBack,
  onPrev,
  onNext,
}: {
  level: Level;
  t: T;
  readOnly: boolean;
  edit: EditBar | undefined;
  position: { index: number; total: number } | null;
  onBack: () => void;
  onPrev: () => void;
  onNext: () => void;
}) {
  const actions = editActions(level, edit, t);

  return (
    <div
      data-actions
      className="sticky -top-5 z-10 -mx-4 -mt-4 flex items-center gap-2 rounded-t-lg border-b border-border bg-panel px-4 py-2"
    >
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
      {readOnly ? <span className="text-caption text-muted">{t('chainEditHint')}</span> : null}
      {readOnly ? <Tag>{t('readOnly')}</Tag> : null}
      {actions}
    </div>
  );
}
