import type { TFunction } from 'i18next';
import type { ContractsMarkdownLabels } from '@/common/types/export/contracts-labels';
import { CONTRACTS_NAMESPACE, i18n } from '@/i18n';

/**
 * Without `language` the labels are in that of the interface. The strings live under `export.*` of
 * the `contracts` namespace, which the caller has loaded (`ensureContractsNamespace`).
 */
export function contractsMarkdownLabels(language?: string): ContractsMarkdownLabels {
  const t = i18n.getFixedT(language ?? null, CONTRACTS_NAMESPACE);

  return {
    section: t('export.section'),
    untitled: t('export.untitled'),
    unnamedMessage: t('export.unnamedMessage'),
    incomplete: t('export.incomplete'),
    formMismatch: t('export.formMismatch'),
    unknownForm: t('export.unknownForm'),
    conflict: t('export.conflict'),
    forms: formLabels(t),
    ...sideLabels(t),
    ...columnLabels(t),
    ...partLabels(t),
  };
}

function formLabels(t: TFunction<typeof CONTRACTS_NAMESPACE>): ContractsMarkdownLabels['forms'] {
  return {
    http: t('export.forms.http'),
    websocket: t('export.forms.websocket'),
    grpc: t('export.forms.grpc'),
    async: t('export.forms.async'),
    data: t('export.forms.data'),
    generic: t('export.forms.generic'),
  };
}

function sideLabels(t: TFunction<typeof CONTRACTS_NAMESPACE>) {
  return {
    signature: t('export.signature'),
    parties: t('export.parties'),
    description: t('export.description'),
    responsibility: t('export.responsibility'),
    initiator: t('export.initiator'),
    provider: t('export.provider'),
    storage: t('export.storage'),
    opensConnection: t('export.opensConnection'),
    acceptsConnection: t('export.acceptsConnection'),
    sender: t('export.sender'),
    receiver: t('export.receiver'),
    streamRequests: t('export.streamRequests'),
    streamResponses: t('export.streamResponses'),
    publishes: t('export.publishes'),
    reads: t('export.reads'),
    queueEnd: t('export.queueEnd'),
    queue: t('export.queue'),
    publishers: t('export.publishers'),
    readers: t('export.readers'),
  } satisfies Partial<ContractsMarkdownLabels>;
}

function columnLabels(t: TFunction<typeof CONTRACTS_NAMESPACE>) {
  return {
    fieldName: t('export.fieldName'),
    fieldType: t('export.fieldType'),
    fieldRequired: t('export.fieldRequired'),
    fieldDescription: t('export.fieldDescription'),
    yes: t('export.yes'),
    no: t('export.no'),
    code: t('export.code'),
    status: t('export.status'),
  } satisfies Partial<ContractsMarkdownLabels>;
}

function partLabels(t: TFunction<typeof CONTRACTS_NAMESPACE>) {
  return {
    example: t('export.example'),
    pathParams: t('export.pathParams'),
    query: t('export.query'),
    headers: t('export.headers'),
    contentType: t('export.contentType'),
    body: t('export.body'),
    request: t('export.request'),
    response: t('export.response'),
    responseBody: t('export.responseBody'),
    responses: t('export.responses'),
    metadata: t('export.metadata'),
    path: t('export.path'),
    message: t('export.message'),
    reply: t('export.reply'),
    when: t('export.when'),
    payload: t('export.payload'),
    errors: t('export.errors'),
    condition: t('export.condition'),
    conditionText: t('export.conditionText'),
    dataIn: t('export.dataIn'),
    result: t('export.result'),
    consistency: t('export.consistency'),
    input: t('export.input'),
    inputExample: t('export.inputExample'),
    output: t('export.output'),
    outputExample: t('export.outputExample'),
  } satisfies Partial<ContractsMarkdownLabels>;
}
