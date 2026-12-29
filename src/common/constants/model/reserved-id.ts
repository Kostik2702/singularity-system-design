/** The keys that an id cannot be. */
export const RESERVED_ID = {
  proto: '__proto__',
  constructor: 'constructor',
  prototype: 'prototype',
} as const;
