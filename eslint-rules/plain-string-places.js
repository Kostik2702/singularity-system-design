/** Where the compiler only knows `string`: the places whose value is a value of the named map. */
export const PLAIN_STRING_PLACES = [
  {
    map: 'DOM_EVENT',
    firstArgumentOf: ['addEventListener', 'removeEventListener'],
    comparedWithProperty: ['type'],
  },
  { map: 'KEYBOARD_KEY', comparedWithProperty: ['key'], comparedWithVariable: ['key'] },
  {
    map: 'TAURI_COMMAND',
    firstArgumentOf: ['invoke', 'checkInjected'],
    comparedWithVariable: ['command'],
  },
  { map: 'STORAGE_OP', firstArgumentOf: ['checkInjected'] },
  {
    map: 'EDGE_TYPE',
    comparedWithProperty: ['form', 'type'],
    comparedWithVariable: ['form'],
    valueOfProperty: ['form', 'type'],
  },
  {
    map: 'NODE_TYPE',
    comparedWithProperty: ['type'],
    comparedWithVariable: ['typeKey'],
    valueOfProperty: ['type'],
  },
  {
    map: 'MESSAGE_DIRECTION',
    comparedWithProperty: ['direction'],
    comparedWithVariable: ['direction'],
    valueOfProperty: ['direction'],
  },
  {
    map: 'GRPC_CALL',
    comparedWithProperty: ['call'],
    comparedWithVariable: ['call'],
    valueOfProperty: ['call'],
  },
  { map: 'CONTRACT_WARNING', comparedWithProperty: ['code'], valueOfProperty: ['code'] },
  { map: 'HTTP_METHOD', valueOfProperty: ['method'] },
  { map: 'DATA_OPERATION', valueOfProperty: ['operation'] },
  { map: 'I18N_NAMESPACE', valueOfProperty: ['ns'] },
];
