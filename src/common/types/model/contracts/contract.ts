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

export interface ContractCommon {
  id: string;
  form: string;
  title?: string;
  description?: string;
  responsibility?: { from?: string; to?: string };
}

export interface HttpResponse {
  id: string;
  status?: number;
  description?: string;
  headers?: ContractField[];
  body?: ContractField[];
  example?: string;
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
  errors?: { id: string; status: string; description?: string }[];
}

export interface WebSocketContract extends ContractCommon {
  form: 'websocket';
  path?: string;
  message: WsMessage;
  replies?: (WsMessage & { id: string; when?: string })[];
  errors?: ContractErrorEntry[];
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
