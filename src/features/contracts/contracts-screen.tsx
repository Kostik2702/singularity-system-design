import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import type { ContractsBlock } from '../../common/types/editor/store';
import type { ContractRowActions } from '../../common/types/features/contracts/contract-row';
import type {
  ContractsScreenFullProps,
  ContractsNav,
  ContractsLevel,
  ContractEditBar,
  ContractsFrameParts,
  TrailItem,
  ActionRowProps,
  ContractListFilter,
  ContractsRetryOrigin,
} from '../../common/types/features/contracts/contracts-screen';
import type { ContractListPlaces, FocusTarget } from '../../common/types/features/contracts/focus';
import type {
  ContractListGroup,
  ContractListModel,
  ContractListRow,
  UnreadContractRecord,
} from '../../common/types/features/contracts/rows';
import type { ContractsPhaseKind, SliceEdge } from '../../common/types/features/contracts/slice';
import type { Translate } from '../../common/types/features/contracts/translate';
import type { ContractFormKey, EdgeContractRef } from '../../common/types/model/contracts/contract';
import type { ProjectError } from '../../common/types/storage/project';
import { CONTRACTS_PHASE } from '../../common/constants/editor/contracts-phase';
import { FOCUS_TARGET } from '../../common/constants/features/focus-target';
import { LANGUAGE } from '../../common/constants/shared/language';
import { CONTRACTS_LEVEL } from '../../common/constants/features/contracts-level';
import { KEYBOARD_KEY } from '../../common/constants/shared/keyboard-key';
import { DOM_EVENT } from '../../common/constants/shared/dom-event';
import { CONTRACT_LIST_KIND } from '../../common/constants/features/contract-list-kind';
import { PROJECT_ERROR } from '../../common/constants/storage/project-error';
import { CONTRACTS_READ_FAILURE } from '../../common/constants/editor/contracts-read-failure';
import { CONTRACT_ROLE } from '../../common/constants/features/contract-role';
import { HISTORY_STEP } from '../../common/constants/editor/history-step';
import { ProjectOpError } from '../app-context';
import { CONTRACTS_NS, ensureContractsNamespace, i18n } from '../../i18n';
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
} from './focus';
import { useHeldEnterGuard } from './held-enter';
import { rowTitle } from './contract-row';
import { ContractList } from './contract-list';
import { PickDialog } from './pick-dialog';
import { LoadingPlaceholder } from './loading-placeholder';
import { rolesOf } from './roles';
import { buildDetailModel, buildListModel, filterModel, hasOwnId, isAddressable } from './rows';
import { SidesHeader } from './sides-header';
import { selectionKey, useBlock, useContractsSlice, usePhaseKind, useSchemaName } from './slice';
import { StatusLine, useLostFocus, useStandingAction, useStepsHeard } from './status-line';
import { useAnnouncer } from './use-announcer';
import { useEditActions } from './use-edit-actions';
import { useT } from './use-t';

/** Список под набранным фильтром; один и для отрисовки, и для выбора строки после удаления. */
const filtered = (
  model: ContractListModel,
  filter: string | null,
  untitled: string,
): ContractListModel =>
  filter !== null && filter.trim() !== '' ? filterModel(model, filter, untitled) : model;

/** Куда встаёт фокус, когда вид открылся. */
function initialFocus(phase: ContractsPhaseKind): FocusTarget {
  if (phase === CONTRACTS_PHASE.ready) {
    return { k: FOCUS_TARGET.first };
  }

  if (phase === CONTRACTS_PHASE.blocked) {
    return { k: FOCUS_TARGET.panel };
  }

  return { k: FOCUS_TARGET.back };
}

/** Ключ строки на той связи, как у `rowKeyOf`: повтор id различается местом. */
function rowKeyOnEdge(row: ContractListRow, edgeId: string): string {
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
      if (i18n.hasResourceBundle(LANGUAGE.en, CONTRACTS_NS)) {
        show();
      }
    });

    return () => {
      alive = false;
    };
  }, []);

  return ready;
}

/** Вид контрактов (7.6): ленивая точка входа; строки читаются после загрузки пространства `contracts`. */
export function ContractsScreen(props: ContractsScreenFullProps): ReactElement {
  const ready = useNamespace();

  useHeldEnterGuard();

  // Без текста: ключ `contracts.loading` лежит в ещё не загруженном пространстве, а первые 150 мс место пустое (ux.md:208).
  if (!ready) {
    return (
      <>
        {props.renderFrame({
          trail: [],
          level: CONTRACTS_LEVEL.list,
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
}: ContractsScreenFullProps): ReactNode {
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
  const [filterState, setFilterState] = useState<ContractListFilter>({
    key: '',
    text: '',
  });

  const selKey = selectionKey(selection);
  const typed = filterState.key === selKey ? filterState.text : '';
  const [nav, setNav] = useState<ContractsNav>({
    key: selKey,
    level: CONTRACTS_LEVEL.list,
    rowKey: null,
    editing: false,
  });
  const current: ContractsNav =
    nav.key === selKey
      ? nav
      : { key: selKey, level: CONTRACTS_LEVEL.list, rowKey: null, editing: false };
  // Список строится на уровне списка, на детали - только открытая строка и порядок ключей: набор в поле большого
  // контракта не описывает заново сотни соседей (NFR-06).
  const atList = current.level === CONTRACTS_LEVEL.list;
  const listing = useMemo(() => (atList ? buildListModel(slice) : null), [slice, atList]);
  const detail = useMemo(
    () => (atList ? null : buildDetailModel(slice, current.rowKey ?? '')),
    [slice, atList, current.rowKey],
  );
  const loaded = listing !== null || detail !== null;
  const kind = listing?.kind ?? detail?.kind;
  const total = listing?.rows.length ?? detail?.keys.length ?? 0;
  const row = detail?.row;
  const level: ContractsLevel = row === undefined ? CONTRACTS_LEVEL.list : CONTRACTS_LEVEL.detail;
  const vanished =
    current.level === CONTRACTS_LEVEL.detail &&
    phase === CONTRACTS_PHASE.ready &&
    detail !== null &&
    row === undefined;
  const [deletedCount, setDeletedCount] = useState(0);

  if (vanished) {
    // FR-27: открытый контракт исчез; сброс уровня и сигнал объявлению - в самой отрисовке, до фиксации.
    setNav({ key: selKey, level: CONTRACTS_LEVEL.list, rowKey: null, editing: false });
    setDeletedCount((n) => n + 1);
  }

  const [retryFrom, setRetryFrom] = useState<ContractsRetryOrigin | null>(null);
  const [startFailed, setStartFailed] = useState(false);
  const [startRefusal, setStartRefusal] = useState<ProjectError | null>(null);
  const [lastBlock, setLastBlock] = useState<ContractsBlock | null>(block);

  if (block !== null && block !== lastBlock) {
    setLastBlock(block);
  }

  const retrying =
    retryFrom !== null &&
    phase !== CONTRACTS_PHASE.ready &&
    !(phase === CONTRACTS_PHASE.blocked && block !== retryFrom.block);

  const rootRef = useRef<HTMLDivElement>(null);
  const [focusReq, requestFocus] = useState<FocusTarget>(initialFocus(phase));
  const focusNow = (target: FocusTarget) => {
    const root = rootRef.current;
    const el = root === null ? null : findTarget(root, target);

    el?.focus();
    el?.scrollIntoView?.({ block: 'nearest' });
  };

  // FR-24: где стоял список выборки перед уходом в деталь
  const placesRef = useRef<(ContractListPlaces & Pick<ContractsNav, 'key'>) | null>(null);
  const skipList = useRef(false);
  const handledBlock = useRef<ContractsBlock | null>(null);
  const prevPhase = useRef(phase);

  // FR-3: любой вход в правку просит первое обязательное поле, чтение - заголовок
  const open = (next: ContractsNav, from?: string) => {
    // переходы внутри детали место списка не меняют
    if (level === CONTRACTS_LEVEL.list && rootRef.current !== null) {
      placesRef.current = { key: selKey, ...listPlaces(rootRef.current, from) };
    }

    edit.clearJoined();
    setNav(next);
    requestFocus({ k: next.editing ? FOCUS_TARGET.field : FOCUS_TARGET.detail });
  };

  const toList = () => {
    edit.clearJoined();
    const target: FocusTarget =
      row === undefined ? { k: FOCUS_TARGET.first } : { k: FOCUS_TARGET.row, key: row.key };

    requestFocus({ ...target, returns: true });
    setNav({ key: selKey, level: CONTRACTS_LEVEL.list, rowKey: null, editing: false });
  };

  const back = () => (level === CONTRACTS_LEVEL.detail ? toList() : onExit());
  const backEvent = useEffectEvent(back);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== KEYBOARD_KEY.escape || escapeBelongsElsewhere(event)) {
        return;
      }

      event.preventDefault();
      backEvent();
    };

    document.addEventListener(DOM_EVENT.keydown, onKey);

    return () => document.removeEventListener(DOM_EVENT.keydown, onKey);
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

    focusNow({ k: FOCUS_TARGET.first });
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
    if (phase !== CONTRACTS_PHASE.ready || !loaded) {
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
      announce(
        t(kind === CONTRACT_LIST_KIND.edge ? 'announce.list' : 'announce.listMessages', {
          count: total,
        }),
      );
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
      (active instanceof HTMLElement && active.dataset['focus'] === FOCUS_TARGET.back) ||
      retryFrom !== null;

    if (!untouched) {
      return;
    }

    if (phase === CONTRACTS_PHASE.ready) {
      focusNow({ k: FOCUS_TARGET.first });
    } else if (phase === CONTRACTS_PHASE.blocked) {
      focusNow({ k: retryFrom !== null ? FOCUS_TARGET.retry : FOCUS_TARGET.panel });
    }
  }, [phase, retryFrom]);

  // «Повторить» кончилось той же или другой причиной (ux.md §2.5).
  useEffect(() => {
    if (retryFrom === null || phase !== CONTRACTS_PHASE.blocked || block === retryFrom.block) {
      return;
    }

    if (handledBlock.current === block) {
      return;
    }

    handledBlock.current = block;
    announce(t('announce.stillBlocked'));
    focusNow({ k: FOCUS_TARGET.retry });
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
  const rowEdge = (r: ContractListRow) => slice.edges.find((e) => e.id === r.edgeId) ?? first;

  const openRow = (r: ContractListRow) =>
    open({ key: selKey, level: CONTRACTS_LEVEL.detail, rowKey: r.key, editing: false }, r.key);
  const openEdge = (edgeId: string) => onSelectionChange({ kind: CONTRACT_LIST_KIND.edge, edgeId });

  const canEdit =
    phase === CONTRACTS_PHASE.ready && loaded && slice.selection.kind === CONTRACT_LIST_KIND.edge;
  const addLabel = t(first?.queueEnd == null ? 'add' : 'addMessage');
  const openNew = (edgeId: string, contractId: string) => {
    open({
      key: selKey,
      level: CONTRACTS_LEVEL.detail,
      rowKey: `${edgeId}/${contractId}`,
      editing: true,
    });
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

  const addMessage = (source: EdgeContractRef | null) => {
    setPicking(false);

    if (first === undefined) {
      return;
    }

    const id = edit.addMessage(first, source);

    if (id !== null) {
      openNew(first.id, id);
    }
  };

  const removeRow = (r: ContractListRow) => {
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
    setNav({ key: selKey, level: CONTRACTS_LEVEL.list, rowKey: null, editing: false });
  };

  // Одно правило для списка и детали (SSD-800, SSD-808): место, а не ключ соседа, - у повтора id ключ меняется.
  const removeAt = (r: ContractListRow, all: ContractListModel): boolean => {
    // `typed`, а не `filter`: при одной строке фильтр не действует, но и место тогда одно
    const at = placeAmong(all.rows, filtered(all, typed, t('untitled')).rows, r.key);
    const removed = edit.remove(rowEdge(r)!, r.contractId);

    if (removed) {
      requestFocus({ k: FOCUS_TARGET.rowAt, at, key: r.key });
    }

    return removed;
  };

  const duplicateRow = (r: ContractListRow) => {
    const edge = rowEdge(r)!;
    const id = edit.duplicate(edge, r.contractId);

    if (id === null) {
      return;
    }

    // FR-126: деталь копии открывается в режиме правки и из строки списка, и из детали (в том числе из чтения);
    // копия контракта незнакомой формы правки не имеет.
    open(
      {
        key: selKey,
        level: CONTRACTS_LEVEL.detail,
        rowKey: `${edge.id}/${id}`,
        editing: r.read.known,
      },
      r.key,
    );
  };

  const moveRow = (r: ContractListRow, group: ContractListGroup, delta: -1 | 1) => {
    const edge = rowEdge(r)!;
    const neighbour = group.rows[group.rows.indexOf(r) + delta];

    if (neighbour === undefined || neighbour.edgeId !== r.edgeId) {
      return;
    }

    // Сосед без id (SSD-659) и повтор id (SSD-674) по contractId запись не находят (повтор нашёл бы первую): их позиция - index.
    const to = isAddressable(neighbour)
      ? edge.contracts?.findIndex(
          (c) => (c as UnreadContractRecord | null)?.id === neighbour.contractId,
        )
      : neighbour.index;

    if (to !== undefined && to >= 0) {
      edit.move(edge, r.contractId, to);
    }
  };

  const actionsOf = (
    r: ContractListRow,
    group: ContractListGroup,
  ): ContractRowActions | undefined => {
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
    if (level === CONTRACTS_LEVEL.detail) {
      return focusNow({ k: FOCUS_TARGET.detail });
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
      const told: string[] = [PROJECT_ERROR.manifestUnreadable, PROJECT_ERROR.projectMismatch];

      if (!(error instanceof ProjectOpError) || !told.includes(error.projectError.code)) {
        throw error;
      }

      setStartRefusal(error.projectError);
      done = null;
    }

    if (done !== null) {
      announce(t('announce.startedOver'));
      requestFocus({ k: FOCUS_TARGET.first });
    } else {
      setStartFailed(true);
      requestFocus({ k: FOCUS_TARGET.startOver });
    }
  };

  const trail: TrailItem[] = [{ label: schemaName, onActivate: onExit }];

  if (first !== undefined) {
    const label =
      slice.selection.kind === CONTRACT_LIST_KIND.chain &&
      slice.edges[1] !== undefined &&
      slice.queue !== null
        ? t('trail.chain', {
            a: (first.from.id === slice.queue.id ? first.to : first.from).name,
            b: (slice.edges[1].from.id === slice.queue.id ? slice.edges[1].to : slice.edges[1].from)
              .name,
            queue: slice.queue.name,
          })
        : edgeLabel(first);

    trail.push(level === CONTRACTS_LEVEL.detail ? { label, onActivate: toList } : { label });

    if (row !== undefined) {
      trail.push({ label: rowTitle(row, t) });
    }
  }

  const index = detail !== null && row !== undefined ? detail.keys.indexOf(row.key) : -1;
  const step = (delta: number) => {
    const nextKey = detail?.keys[index + delta];

    if (nextKey !== undefined) {
      open({
        key: selKey,
        level: CONTRACTS_LEVEL.detail,
        rowKey: nextKey,
        editing: current.editing,
      });
    }
  };

  const body = bodyOf();

  function bodyOf(): ReactNode {
    const shown = block ?? lastBlock;

    if (phase === CONTRACTS_PHASE.blocked || (retrying && shown !== null)) {
      return shown === null ? null : (
        <BlockedPanel
          block={shown}
          schemaName={schemaName}
          ownerName={
            shown.code === CONTRACTS_READ_FAILURE.foreign ||
            shown.code === CONTRACTS_READ_FAILURE.conflict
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

    if (phase !== CONTRACTS_PHASE.ready) {
      return <LoadingPlaceholder t={t} />;
    }

    if (!loaded || first === undefined) {
      return null;
    }

    if (row !== undefined) {
      const edge = rowEdge(row)!;
      const roles =
        kind === CONTRACT_LIST_KIND.chain
          ? [CONTRACT_ROLE.participant, CONTRACT_ROLE.queue, CONTRACT_ROLE.participant]
          : [...rolesOf(edge)];
      const peerEdge =
        row.peer === null ? null : slice.edges.find((e) => e.id === row.peer!.edgeId);
      const openOnEdge =
        kind === CONTRACT_LIST_KIND.chain && slice.queue !== null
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
                    key: selectionKey({ kind: CONTRACT_LIST_KIND.edge, edgeId: e.id }),
                    level: CONTRACTS_LEVEL.detail,
                    rowKey: target,
                    editing: false,
                  });
                  onSelectionChange({ kind: CONTRACT_LIST_KIND.edge, edgeId: e.id });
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
          lanes={row.lanes.map((end, i) => ({ end, role: roles[i] ?? CONTRACT_ROLE.participant }))}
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
          readOnly={slice.selection.kind === CONTRACT_LIST_KIND.chain}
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
                    requestFocus({ k: current.editing ? FOCUS_TARGET.detail : FOCUS_TARGET.field });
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
        {level === CONTRACTS_LEVEL.list ? (
          <SidesHeader edges={slice.edges} queue={slice.queue} t={t} />
        ) : null}
        <div
          aria-busy={
            phase === CONTRACTS_PHASE.loading || phase === CONTRACTS_PHASE.unloaded
              ? true
              : undefined
          }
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
              onStep?.(HISTORY_STEP.undo, undoScope.edges);
            }

            dismiss();
          }}
          onFocusLost={onFocusLost}
        />
      ),
  };

  return renderFrame(parts);
}

/** Действия правки справа в ряду: на списке «Добавить», на детали - действия открытой строки. */
function editActions(
  level: ContractsLevel,
  edit: ContractEditBar | undefined,
  t: Translate,
): ReactNode {
  if (edit === undefined) {
    return null;
  }

  if (level === CONTRACTS_LEVEL.list) {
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

function ActionRow({ level, t, readOnly, edit, position, onBack, onPrev, onNext }: ActionRowProps) {
  const actions = editActions(level, edit, t);

  return (
    <div
      data-actions
      className="sticky -top-5 z-10 -mx-4 -mt-4 flex items-center gap-2 rounded-t-lg border-b border-border bg-panel px-4 py-2"
    >
      <Button variant="quiet" data-focus="back" onClick={onBack}>
        <Icon name="arrow-left" size="sm" />
        {t(level === CONTRACTS_LEVEL.detail ? 'backToList' : 'backToSchema')}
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
