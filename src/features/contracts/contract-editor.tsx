import { memo, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import type { ContractEditorSlots } from '../../common/types/features/contracts/contract-editor';
import type {
  ContractEditCommands,
  ContractEditData,
} from '../../common/types/features/contracts/edit-context';
import type { Translate } from '../../common/types/features/contracts/translate';
import type { ContractFormKey } from '../../common/types/model/contracts/contract';
import type { ContractPath } from '../../common/types/model/contracts/contract-path';
import type { RawRecord } from '../../common/types/shared/raw-record';
import { DATA_OPERATIONS, GRPC_CALLS, GRPC_STATUSES, HTTP_METHODS } from '../../model';
import { Notice } from '../../ui/components/notice';
import {
  EditCommandsContext,
  EditDataContext,
  createEditDataSource,
  useEditCommands,
  useEditSelect,
} from './edit-context';
import {
  AreaField,
  ExampleField,
  FieldBlock,
  PartCards,
  PickField,
  SegField,
  TextField,
  newPartId,
  rawOptions,
} from './edit-fields';
import { getAt, str } from './edit-support';
import { CommitField, QueueNotices, RoleField } from './queue-fields';
import { rolesOf } from './roles';

/**
 * Обязательные текстовые поля формы по порядку: при входе в правку фокус получает первое пустое, без пустых первое
 * (ux.md §1.4; SSD-808, G-9). Списки и переключатели сюда не входят: список открылся бы от автоповтора Enter.
 */
export const REQUIRED_CONTROLS: { readonly [K in ContractFormKey]: readonly ContractPath[] } = {
  http: [['path']],
  grpc: [['service'], ['method']],
  websocket: [['message', 'name']],
  async: [['name']],
  data: [['object']],
  generic: [['operation']],
};

/** Ключ части, которой не хватает, - ключ подписи в пространстве `contracts` (для заметки FR-35). */
export const MISSING_LABELS: { readonly [K in ContractFormKey]: Readonly<Record<string, string>> } =
  {
    http: { method: 'form.method', path: 'form.path' },
    grpc: { service: 'form.service', method: 'form.rpcMethod' },
    websocket: { message: 'form.firstMessage' },
    async: { name: 'form.messageName' },
    data: { operation: 'form.operation', object: 'form.object' },
    generic: { operation: 'form.operationName' },
  };

export function firstControlKey(form: ContractFormKey, raw: RawRecord): string {
  const controls = REQUIRED_CONTROLS[form];
  const blank = controls.find((p) => str(getAt(raw, p)).trim() === '') ?? controls[0];

  return JSON.stringify(blank ?? []);
}

function Common() {
  const nodes = useEditSelect((d) => {
    const [fromRole, toRole] = rolesOf(d.edge);

    return [
      { node: d.edge.from.name, key: 'from', role: fromRole },
      { node: d.edge.to.name, key: 'to', role: toRole },
    ];
  });
  const { t } = useEditCommands();

  return (
    <>
      <TextField path={['title']} label={t('form.title')} />
      <AreaField path={['description']} label={t('form.behavior')} />
      <section data-section="responsibility" className="flex flex-col gap-2">
        <h3 className="text-body font-semibold text-text">{t('section.responsibility')}</h3>
        {nodes.map(({ node, key, role }) => (
          <AreaField
            key={key}
            path={['responsibility', key]}
            label={t('responsibleEdit', { node, role: t(`role.${role}`) })}
          />
        ))}
      </section>
    </>
  );
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="flex flex-col gap-3">
    <h3 className="text-body font-semibold text-text">{title}</h3>
    {children}
  </section>
);

function CodeCards({ path }: { path: ContractPath }) {
  const { t } = useEditCommands();

  return (
    <PartCards
      path={path}
      titleKey="part.error"
      deleteKey="deleteError"
      addKey="addError"
      make={() => ({ id: newPartId() })}
    >
      {(at) => (
        <>
          <TextField path={at('code')} label={t('field.code')} mono />
          <TextField path={at('description')} label={t('field.description')} />
        </>
      )}
    </PartCards>
  );
}

function Direction({ path }: { path: ContractPath }) {
  const names = useEditSelect((d) => ({ from: d.edge.from.name, to: d.edge.to.name }));
  const { t } = useEditCommands();

  return (
    <SegField
      path={path}
      label={t('form.direction')}
      options={[
        { value: 'forward', label: `${names.from} → ${names.to}` },
        { value: 'backward', label: `${names.to} → ${names.from}` },
      ]}
    />
  );
}

/** Редактор по форме: таблица, как `BUILDERS` чтения, - без ветвления по форме внутри компонентов. */

const FORM_EDITORS: { readonly [K in ContractFormKey]: (slots: ContractEditorSlots) => ReactNode } =
  {
    http: function Http({ common }: ContractEditorSlots) {
      const { t } = useEditCommands();

      return (
        <>
          <PickField
            path={['method']}
            label={t('form.method')}
            options={rawOptions(HTTP_METHODS)}
          />
          <TextField path={['path']} label={t('form.path')} mono />
          {common}
          <Section title={t('section.request')}>
            <TextField
              path={['contentType']}
              label={t('form.contentType')}
              mono
              placeholder="application/json"
            />
            <FieldBlock path={['pathParams']} label={t('block.pathParams')} />
            <FieldBlock path={['query']} label={t('block.query')} />
            <FieldBlock path={['headers']} label={t('block.headers')} />
            <FieldBlock path={['body']} label={t('block.requestBody')} />
            <ExampleField path={['example']} label={t('example.request')} />
          </Section>
          <Section title={t('section.responses')}>
            <PartCards
              path={['responses']}
              titleKey="part.response"
              deleteKey="deleteResponse"
              addKey="addResponse"
              make={() => ({ id: newPartId() })}
            >
              {(at) => (
                <>
                  <TextField path={at('status')} label={t('field.code')} mono numeric />
                  <TextField path={at('description')} label={t('field.description')} />
                  <FieldBlock path={at('headers')} label={t('block.headers')} />
                  <FieldBlock path={at('body')} label={t('block.responseBody')} />
                  <ExampleField path={at('example')} label={t('example.response')} />
                </>
              )}
            </PartCards>
          </Section>
        </>
      );
    },
    grpc: function Grpc({ common }: ContractEditorSlots) {
      const { t } = useEditCommands();

      return (
        <>
          <TextField path={['service']} label={t('form.service')} mono />
          <TextField path={['method']} label={t('form.rpcMethod')} mono />
          <PickField path={['call']} label={t('form.callKind')} options={rawOptions(GRPC_CALLS)} />
          {common}
          <Section title={t('section.request')}>
            <FieldBlock path={['metadata']} label={t('block.metadata')} />
            <TextField path={['request', 'message']} label={t('form.message')} mono />
            <FieldBlock path={['request', 'fields']} label={t('block.fields')} />
            <ExampleField path={['request', 'example']} label={t('example.request')} />
          </Section>
          <Section title={t('section.result')}>
            <TextField path={['response', 'message']} label={t('form.message')} mono />
            <FieldBlock path={['response', 'fields']} label={t('block.fields')} />
            <ExampleField path={['response', 'example']} label={t('example.response')} />
          </Section>
          <Section title={t('section.errors')}>
            <PartCards
              path={['errors']}
              titleKey="part.error"
              deleteKey="deleteError"
              addKey="addError"
              make={() => ({ id: newPartId(), status: 'UNKNOWN' })}
            >
              {(at) => (
                <>
                  <PickField
                    path={at('status')}
                    label={t('form.status')}
                    options={rawOptions(GRPC_STATUSES)}
                  />
                  <TextField path={at('description')} label={t('field.description')} />
                </>
              )}
            </PartCards>
          </Section>
        </>
      );
    },
    websocket: function WebSocket({ common }: ContractEditorSlots) {
      const first = useEditSelect((d) =>
        getAt(d.raw, ['message', 'direction']) === 'backward' ? 'forward' : 'backward',
      );
      const { t } = useEditCommands();

      return (
        <>
          <TextField path={['path']} label={t('form.wsPath')} mono />
          <TextField path={['message', 'name']} label={t('form.firstMessage')} mono />
          <Direction path={['message', 'direction']} />
          {common}
          <Section title={t('section.messages')}>
            <FieldBlock path={['message', 'fields']} label={t('block.fields')} />
            <ExampleField path={['message', 'example']} label={t('example.message')} />
            <PartCards
              path={['replies']}
              titleKey="part.reply"
              deleteKey="deleteReply"
              addKey="addReply"
              make={() => ({ id: newPartId(), name: '', direction: first })}
            >
              {(at) => (
                <>
                  <TextField path={at('name')} label={t('form.messageName')} mono />
                  <Direction path={at('direction')} />
                  <TextField path={at('when')} label={t('form.when')} />
                  <FieldBlock path={at('fields')} label={t('block.fields')} />
                  <ExampleField path={at('example')} label={t('example.message')} />
                </>
              )}
            </PartCards>
          </Section>
          <Section title={t('section.errors')}>
            <CodeCards path={['errors']} />
          </Section>
        </>
      );
    },
    async: function Async({ common }: ContractEditorSlots) {
      const queued = useEditSelect((d) => d.queue !== null);
      const duplicateMessage = useEditSelect((d) => d.duplicateMessage);
      const { t } = useEditCommands();

      return (
        <>
          <QueueNotices />
          {duplicateMessage ? (
            <Notice view="inline" tone="warning">
              {t('warn.duplicateMessage')}
            </Notice>
          ) : null}
          {!queued ? (
            <>
              <TextField path={['channel']} label={t('form.channel')} mono />
              <TextField path={['name']} label={t('form.messageName')} mono />
              <Direction path={['direction']} />
            </>
          ) : (
            <>
              <CommitField path={['channel']} label={t('form.channel')} mono />
              <CommitField path={['name']} label={t('form.messageName')} mono />
              <RoleField />
            </>
          )}
          {common}
          <Section title={t('section.message')}>
            <FieldBlock path={['headers']} label={t('block.headersAndKey')} />
            <FieldBlock path={['payload']} label={t('block.payload')} />
            <ExampleField path={['example']} label={t('example.message')} />
          </Section>
          <Section title={t('section.processingErrors')}>
            <CodeCards path={['errors']} />
          </Section>
        </>
      );
    },
    data: function Data({ common }: ContractEditorSlots) {
      const { t } = useEditCommands();

      return (
        <>
          <SegField
            path={['operation']}
            label={t('form.operation')}
            options={rawOptions(DATA_OPERATIONS)}
          />
          <TextField path={['object']} label={t('form.object')} mono />
          {common}
          <Section title={t('section.operation')}>
            <FieldBlock path={['condition']} label={t('block.condition')} />
            <AreaField path={['conditionText']} label={t('form.conditionText')} />
            <FieldBlock path={['data']} label={t('block.data')} />
          </Section>
          <Section title={t('section.result')}>
            <FieldBlock path={['result']} label={t('block.result')} />
            <ExampleField path={['example']} label={t('example.generic')} />
          </Section>
          <Section title={t('section.errors')}>
            <CodeCards path={['errors']} />
          </Section>
          <Section title={t('section.consistency')}>
            <AreaField path={['consistency']} label={t('section.consistency')} />
          </Section>
        </>
      );
    },
    generic: function Generic({ common }: ContractEditorSlots) {
      const { t } = useEditCommands();

      return (
        <>
          <TextField path={['operation']} label={t('form.operationName')} mono />
          {common}
          <Section title={t('section.input')}>
            <FieldBlock path={['input']} label={t('block.input')} />
            <ExampleField path={['inputExample']} label={t('example.input')} />
          </Section>
          <Section title={t('section.result')}>
            <FieldBlock path={['output']} label={t('block.output')} />
            <ExampleField path={['outputExample']} label={t('example.output')} />
          </Section>
          <Section title={t('section.errors')}>
            <CodeCards path={['errors']} />
          </Section>
        </>
      );
    },
  };

/** Режим правки детали (ux.md §2.3): общие поля, ответственность сторон и разделы формы контракта. */
export const ContractEditor = memo(
  function ContractEditor({
    form,
    missing,
  }: {
    form: ContractFormKey;
    missing: readonly string[];
  }) {
    const { t } = useEditCommands();
    const Form = FORM_EDITORS[form];
    const what = missing.map((m) => t(MISSING_LABELS[form][m] ?? m).toLowerCase()).join(', ');

    return (
      <div data-testid="contract-editor" className="flex flex-col gap-4">
        {missing.length === 0 ? null : (
          <Notice view="inline" tone="neutral">
            {t('incompleteNote', { what })}
          </Notice>
        )}
        <Form common={<Common />} />
      </div>
    );
  },
  // `missing` приходит новым массивом из описания на каждое нажатие; от его состава зависит только заметка вверху
  (a, b) => a.form === b.form && a.missing.join('\n') === b.missing.join('\n'),
);

/**
 * Контекст правки контракта: команды и перевод стабильны, пока тот же контракт и язык (NFR-06), данные - новые на
 * каждую правку; форма читает их только в оболочках полей, поэтому сама от нажатия не перерисовывается.
 */
export function EditorHost({
  data,
  commandsFor,
  t,
  form,
  missing,
}: {
  data: ContractEditData;
  commandsFor: (edgeId: string, contractId: string) => ContractEditCommands;
  t: Translate;
  form: ContractFormKey;
  missing: readonly string[];
}) {
  const edgeId = data.edge.id;
  const { contractId } = data;
  const commands = useMemo(
    () => ({ ...commandsFor(edgeId, contractId), t }),
    [commandsFor, edgeId, contractId, t],
  );
  const [source] = useState(() => createEditDataSource(data));

  // новые данные видны читающим уже в этом проходе (поле ввода получает значение вместе с нажатием), подписчикам
  // сообщается после коммита: перерисовываются только те, чей срез изменился
  source.put(data);
  useLayoutEffect(() => {
    source.notify();
  }, [source, data]);

  return (
    <EditCommandsContext.Provider value={commands}>
      <EditDataContext.Provider value={source}>
        <ContractEditor form={form} missing={missing} />
      </EditDataContext.Provider>
    </EditCommandsContext.Provider>
  );
}
