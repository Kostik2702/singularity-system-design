export type ContractFormKey = 'http' | 'websocket' | 'grpc' | 'async' | 'data' | 'generic';

export type EdgeEndKey = 'from' | 'to';

/** Относительно стрелки связи: forward = from → to. */
export type MessageDirection = 'forward' | 'backward';

export interface ContractField {
  id: string;
  name: string;
  type: string;
  required?: boolean;
  description?: string;
}

export interface ContractErrorEntry {
  id: string;
  code?: string;
  description?: string;
}

/** A row of an error list of any form: gRPC names its code `status`, the other forms `code`. */
export interface ContractErrorRow {
  code?: string;
  status?: string;
  description?: string;
}

export interface ContractCommon {
  id: string;
  form: string;
  title?: string;
  description?: string;
  responsibility?: ContractResponsibility;
}

export interface ContractResponsibility {
  from?: string;
  to?: string;
}

/** One contract of one edge. */
export interface EdgeContractRef {
  edgeId: string;
  contractId: string;
}

export interface HttpResponse {
  id: string;
  status?: number;
  description?: string;
  headers?: ContractField[];
  body?: ContractField[];
  example?: string;
}

/** A response that has its code. */
export interface CodedHttpResponse extends HttpResponse {
  status: number;
}

export interface GrpcPart {
  message?: string;
  fields?: ContractField[];
  example?: string;
}

export interface WsMessage {
  name: string;
  direction: MessageDirection;
  fields?: ContractField[];
  example?: string;
}

export type Contract =
  HttpContract | GrpcContract | WebSocketContract | AsyncContract | DataContract | GenericContract;

export interface HttpContract extends ContractCommon {
  form: 'http';
  method: string;
  path: string;
  pathParams?: ContractField[];
  query?: ContractField[];
  headers?: ContractField[];
  contentType?: string;
  body?: ContractField[];
  example?: string;
  responses?: HttpResponse[];
}

export interface GrpcContract extends ContractCommon {
  form: 'grpc';
  service: string;
  method: string;
  call: string;
  metadata?: ContractField[];
  request?: GrpcPart;
  response?: GrpcPart;
  errors?: GrpcErrorEntry[];
}

export interface GrpcErrorEntry {
  id: string;
  status: string;
  description?: string;
}

export interface WebSocketContract extends ContractCommon {
  form: 'websocket';
  path?: string;
  message: WsMessage;
  replies?: WsReply[];
  errors?: ContractErrorEntry[];
}

export interface WsReply extends WsMessage {
  id: string;
  when?: string;
}

export interface AsyncContract extends ContractCommon {
  form: 'async';
  name: string;
  channel?: string;
  direction: MessageDirection;
  headers?: ContractField[];
  payload?: ContractField[];
  example?: string;
  errors?: ContractErrorEntry[];
}

export interface DataContract extends ContractCommon {
  form: 'data';
  operation: string;
  object: string;
  condition?: ContractField[];
  conditionText?: string;
  data?: ContractField[];
  result?: ContractField[];
  example?: string;
  errors?: ContractErrorEntry[];
  consistency?: string;
}

export interface GenericContract extends ContractCommon {
  form: 'generic';
  operation: string;
  input?: ContractField[];
  inputExample?: string;
  output?: ContractField[];
  outputExample?: string;
  errors?: ContractErrorEntry[];
}
