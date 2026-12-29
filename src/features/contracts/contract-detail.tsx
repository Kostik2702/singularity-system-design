import { memo, type ReactNode } from 'react';
import type {
  DetailCopyNames,
  EdgeEndNames,
} from '../../common/types/features/contracts/contract-detail';
import type {
  DetailItem,
  DetailSection,
  StepCaption,
  StepCaptions,
} from '../../common/types/features/contracts/detail-model';
import type { ContractListRow } from '../../common/types/features/contracts/rows';
import type { EdgeEndInfo, SliceEdge } from '../../common/types/features/contracts/slice';
import type { Translate } from '../../common/types/features/contracts/translate';
import type { DataTableRow } from '../../common/types/ui/data-table';
import type { SequenceLane, SequenceStep } from '../../common/types/ui/sequence';
import { partKeys, unmarkExactNumbers } from '../../model/contracts';
import { getNodeType } from '../../model/registry';
import { Button } from '../../ui/components/button';
import { CodeBlock } from '../../ui/components/code-block';
import { DataTable } from '../../ui/components/data-table';
import { Icon } from '../../ui/components/icon';
import { Notice } from '../../ui/components/notice';
import { Sequence } from '../../ui/components/sequence';
import { Tag } from '../../ui/components/tag';
import { TypeTile } from '../../ui/components/type-tile';
import { Marks, marksOf } from './marks';
import { OutcomeTags, rowTitle, stepLabel } from './contract-row';
import { detailSections, fieldName, stepCaptions, rowWarningTexts } from './detail-model';
import { sameValue } from './same-value';

const isJson = (text: string): boolean => {
  try {
    JSON.parse(text);

    return true;
  } catch {
    return false;
  }
};

function FieldsTable({ item, t }: { item: Extract<DetailItem, { kind: 'fields' }>; t: Translate }) {
  // id части может повториться (файл правили руками или слили), а ключ строки - нет.
  const keys = partKeys(item.fields.map((f) => f.id));
  const rows: DataTableRow[] = item.fields.map((f, i) => {
    const name = fieldName(f.name);

    return {
      key: keys[i]!,
      depth: name.depth,
      cells: {
        name: (
          <>
            {name.parent === '' ? null : <span className="text-faint">{name.parent}</span>}
            {name.leaf}
          </>
        ),
        type: f.type,
        required: f.required ? (
          <span>
            <Icon name="check" size="xs" aria-hidden="true" className="text-success" />
            <span className="sr-only">{t('field.requiredA11y')}</span>
          </span>
        ) : null,
        description: f.description ?? '',
      },
    };
  });

  return (
    <DataTable
      label={t(item.label)}
      columns={[
        { key: 'name', header: t('field.name'), mono: true },
        { key: 'type', header: t('field.type'), mono: true, width: '110px' },
        { key: 'required', header: t('field.required'), width: '64px' },
        { key: 'description', header: t('field.description'), muted: true },
      ]}
      rows={rows}
    />
  );
}

/** A node without a name is shown by its id, as the export does. */
const shownName = (end: EdgeEndInfo): string => (end.name.trim() === '' ? end.id : end.name);

/**
 * Подписи кнопок копирования примеров в порядке показа: «<подпись>[, <код исхода>]». Совпавшие на карточке
 * (в том числе с сырым JSON, ключ `raw`) получают порядковый номер « (1)», « (2)» в порядке показа, пропуская уже занятые итоговые имена; уникальные не меняются.
 */
function copyLabels(
  sections: readonly DetailSection[],
  raw: string | null,
  t: Translate,
): { names: DetailCopyNames; raw: string | null } {
  const entries: { key: DetailItem | null; label: string }[] = [];

  if (raw !== null) {
    entries.push({ key: null, label: raw });
  }

  for (const section of sections) {
    for (const item of section.items) {
      if (item.kind === 'example') {
        entries.push({ key: item, label: t(item.caption) });
      }

      if (item.kind !== 'outcome') {
        continue;
      }

      for (const inner of item.items) {
        if (inner.kind !== 'example') {
          continue;
        }

        const caption = t(inner.caption);

        entries.push({
          key: inner,
          label: item.code.trim() === '' ? caption : `${caption}, ${item.code}`,
        });
      }
    }
  }

  // Подписи нормализуются как в accname (trim + схлопывание пробелов): иначе «Ack» и «Ack » дали бы одно имя у читалки.
  for (const e of entries) {
    e.label = e.label.trim().replace(/\s+/g, ' ');
  }

  const total = new Map<string, number>();

  for (const e of entries) {
    total.set(e.label, (total.get(e.label) ?? 0) + 1);
  }

  const taken = new Set(entries.filter((e) => total.get(e.label) === 1).map((e) => e.label));
  const next = new Map<string, number>();
  const names = new Map<DetailItem, string>();
  let rawName: string | null = null;

  for (const e of entries) {
    let label = e.label;

    if (total.get(e.label)! > 1) {
      // Номер пропускает занятые итоговые имена: буквальная подпись «Ack (1)» не должна совпасть с номерным «Ack (1)».
      let n = next.get(e.label) ?? 1;

      while (taken.has(`${e.label} (${n})`)) {
        n++;
      }

      label = `${e.label} (${n})`;
      taken.add(label);
      next.set(e.label, n + 1);
    }

    if (e.key === null) {
      rawName = label;
    } else {
      names.set(e.key, label);
    }
  }

  return { names, raw: rawName };
}

function ItemView({
  item,
  t,
  names,
  ends,
}: {
  item: DetailItem;
  t: Translate;
  names: DetailCopyNames;
  ends: EdgeEndNames;
}): ReactNode {
  switch (item.kind) {
    case 'fields':
      return (
        <div className="flex flex-col gap-1">
          <h4 className="text-caption font-semibold text-muted">{t(item.label)}</h4>
          <FieldsTable item={item} t={t} />
        </div>
      );
    case 'example':
      return (
        <div className="flex flex-col gap-1">
          <CodeBlock
            code={item.text}
            caption={t(item.caption)}
            label={isJson(item.text) ? 'json' : undefined}
            copyLabel={t('copy')}
            copyName={t('copyNamed', { label: names.get(item) ?? '' })}
            copiedLabel={t('copied')}
            copyFailedLabel={t('copyFailed')}
            codeLabel={t(item.caption)}
          />
          {isJson(item.text) ? null : (
            <span className="inline-flex items-center gap-1 text-caption text-warning">
              <Icon name="warning" size="xs" aria-hidden="true" />
              {t('mark.exampleNotJson')}
            </span>
          )}
        </div>
      );
    case 'text':
      return (
        <p className="m-0 text-body">
          <span className="text-caption text-faint">{t(item.label)}: </span>
          {item.mono ? (
            <Tag wrap={item.wrap}>{item.text}</Tag>
          ) : (
            <span className="whitespace-pre-wrap">{item.text}</span>
          )}
        </p>
      );
    case 'codes': {
      const keys = partKeys(item.rows.map((r) => r.key));

      return (
        <DataTable
          label={t('field.code')}
          columns={[
            { key: 'code', header: t('field.code'), mono: true, width: '160px' },
            { key: 'description', header: t('field.description'), muted: true },
          ]}
          rows={item.rows.map((r, i) => ({
            key: keys[i]!,
            cells: {
              code: r.code.trim() === '' ? null : <Tag tone="danger">{r.code}</Tag>,
              description: r.description,
            },
          }))}
        />
      );
    }

    case 'outcome':
      return (
        <div className="flex flex-col gap-2 rounded-md border border-border p-2.5">
          <div className="flex items-center gap-2">
            {item.code.trim() === '' ? null : <Tag tone={item.tone}>{item.code}</Tag>}
            {item.direction === undefined ? null : (
              <span className="text-body text-muted">
                {item.direction === 'forward'
                  ? `${ends.from} → ${ends.to}`
                  : `${ends.to} → ${ends.from}`}
              </span>
            )}
            <span className="text-body text-muted">{item.description}</span>
          </div>
          {item.items.map((inner, i) => (
            <ItemView key={i} item={inner} t={t} names={names} ends={ends} />
          ))}
        </div>
      );
  }
}

function SectionView({
  section,
  t,
  names,
  ends,
}: {
  section: DetailSection;
  t: Translate;
  names: DetailCopyNames;
  ends: EdgeEndNames;
}) {
  return (
    <section data-section={section.key} className="flex flex-col gap-2">
      <h3 className="text-body font-semibold text-text">{t(section.title)}</h3>
      {section.items.map((item, i) => (
        <ItemView key={i} item={item} t={t} names={names} ends={ends} />
      ))}
    </section>
  );
}

const Lane = memo(function Lane({
  end,
  role,
  t,
}: {
  end: EdgeEndInfo;
  role: string;
  t: Translate;
}) {
  const def = getNodeType(end.type);

  return (
    <>
      <TypeTile colorToken={def.colorToken} icon={def.icon} size="sm" />
      <span className="max-w-full truncate text-body font-semibold text-text">{end.name}</span>
      <span className="text-caption text-faint">{t(`role.${role}`)}</span>
    </>
  );
}, sameValue);

/** Текст подписи под стрелкой: обёртка из перевода или сам текст; без подписи - `undefined`. */
function captionText(caption: StepCaption | null | undefined, t: Translate): string | undefined {
  if (caption == null) {
    return undefined;
  }

  if (caption.key === null) {
    return caption.text;
  }

  return t(caption.key, { fields: caption.text });
}

/** Подпись стрелки: у запроса своя, у исхода - по направлению относительно стрелки связи. */
function captionOf(captions: StepCaptions | null, request: boolean, forward: boolean) {
  if (request) {
    return captions?.request;
  }

  if (forward) {
    return captions?.forward;
  }

  return captions?.backward;
}

/** Деталь в режиме чтения (ux.md §2.2, вариант A): схема, ответственность, разделы формы; пустого не показывает (FR-23). */
export function ContractDetail({
  row,
  edge,
  lanes,
  onOpenOnEdge,
  editor,
  t,
}: {
  row: ContractListRow;
  edge: SliceEdge;
  /** Дорожки схемы: стороны связи или участник - очередь - участник. */
  lanes: readonly { end: EdgeEndInfo; role: string }[];
  /** Цепочка: переходы «Открыть на связи …» (FR-79). */
  onOpenOnEdge?: readonly { key: string; label: string; open: () => void }[];
  /** Режим правки (ux.md §2.3): форма вместо ответственности и разделов чтения. */
  editor?: ReactNode;
  t: Translate;
}) {
  const { description } = row;
  const warningTexts = rowWarningTexts(row, t);
  const title = rowTitle(row, t);
  const signature = description.flow?.request.label ?? description.signature;
  const contract = row.read.known ? row.read.contract : null;
  const sections = editor !== undefined || contract === null ? [] : detailSections(contract);
  const rawCaption = description.signature === '' ? title : description.signature;
  const copy = copyLabels(sections, description.flow === null ? rawCaption : null, t);
  const sequenceLanes: SequenceLane[] = lanes.map((l) => ({
    key: l.end.id,
    head: <Lane end={l.end} role={l.role} t={t} />,
  }));
  const captions = contract === null ? null : stepCaptions(contract);
  const steps: SequenceStep[] = row.steps.map((step) => {
    const from = lanes[step.from]!.end;
    const to = lanes[step.to]!.end;
    const forward = step.from < step.to;
    const streamCaption = step.stream
      ? t(step.key === 'request' || forward ? 'flow.streamRequests' : 'flow.streamResponses')
      : undefined;
    const caption =
      streamCaption ?? captionText(captionOf(captions, step.key === 'request', forward), t);

    return {
      key: step.key,
      from: step.from,
      to: step.to,
      dashed: step.dashed,
      srLabel: t('flowA11y', { from: from.name, to: to.name }),
      caption,
      label:
        step.tags.length > 0 ? (
          <OutcomeTags step={step} all t={t} />
        ) : (
          <span>{stepLabel(step, t)}</span>
        ),
    };
  });
  const responsibility = contract?.responsibility;
  const sides = [
    { end: edge.from, text: responsibility?.from },
    { end: edge.to, text: responsibility?.to },
  ];
  const ends = { from: shownName(edge.from), to: shownName(edge.to) };
  const described = sides.some((s) => (s.text ?? '').trim() !== '');

  return (
    <article
      data-testid="contract-detail"
      data-editing={editor === undefined ? 'false' : 'true'}
      className="flex flex-col gap-4"
    >
      <header className="flex flex-col gap-1">
        {/* безымянный gRPC или длинный путь в заголовке переносятся, а не растягивают вид */}
        <h2
          data-focus="detail"
          tabIndex={-1}
          className="text-title wrap-anywhere text-text outline-none"
        >
          {title}
        </h2>
        <div className="flex flex-wrap items-center gap-2 text-caption text-muted">
          {signature !== '' && signature !== title ? (
            <span className="font-mono text-mono">{signature}</span>
          ) : null}
          <Marks marks={marksOf(row, edge, t)} />
        </div>
        {editor === undefined &&
        contract?.description !== undefined &&
        contract.description.trim() !== '' ? (
          <p className="m-0 text-body whitespace-pre-wrap text-muted">{contract.description}</p>
        ) : null}
      </header>
      {description.flow === null ? (
        <CodeBlock
          code={unmarkExactNumbers(
            JSON.stringify(row.read.known ? row.read.contract : row.read.raw, null, 2) ?? '',
          )}
          caption={rawCaption}
          label="json"
          copyLabel={t('copy')}
          copyName={t('copyNamed', { label: copy.raw ?? rawCaption })}
          copiedLabel={t('copied')}
          copyFailedLabel={t('copyFailed')}
        />
      ) : (
        <section className="flex flex-col gap-2">
          <h3 className="sr-only">{t('section.flow')}</h3>
          <Sequence mode="full" label={t('section.flow')} lanes={sequenceLanes} steps={steps} />
        </section>
      )}
      {editor === undefined && warningTexts.length > 0 ? (
        <section data-section="warnings" className="flex flex-col gap-2">
          <h3 className="sr-only">{t('section.warnings')}</h3>
          {warningTexts.map((text, i) => (
            <Notice key={`${i}-${text}`} view="inline" tone="warning">
              {text}
            </Notice>
          ))}
        </section>
      ) : null}
      {editor !== undefined ? editor : null}
      {editor === undefined && described ? (
        <section data-section="responsibility" className="flex flex-col gap-2">
          <h3 className="text-body font-semibold text-text">{t('section.responsibility')}</h3>
          <div className="grid grid-cols-2 gap-4">
            {sides.map((side) => (
              <div key={side.end.id} className="flex flex-col gap-0.5">
                <span className="text-caption font-semibold text-muted">
                  {t('responsibleRead', { node: side.end.name })}
                </span>
                {(side.text ?? '').trim() === '' ? (
                  <span className="text-body text-faint">{t('notDescribed')}</span>
                ) : (
                  <span className="text-body whitespace-pre-wrap">{side.text}</span>
                )}
              </div>
            ))}
          </div>
        </section>
      ) : null}
      {sections.map((s) => (
        <SectionView key={s.key} section={s} t={t} names={copy.names} ends={ends} />
      ))}
      {onOpenOnEdge === undefined ? null : (
        <section data-section="chain-open" className="flex flex-wrap gap-2">
          <h3 className="sr-only">{t('section.chainOpen')}</h3>
          {onOpenOnEdge.map((go) => (
            <Button key={go.key} onClick={go.open}>
              {go.label}
            </Button>
          ))}
        </section>
      )}
    </article>
  );
}
