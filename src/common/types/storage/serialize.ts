export type JsonEmitter = (value: unknown, depth: number) => string;

/** The members of an object in the order they are written, and who writes the value of each. */
export interface EmittedMembers {
  readonly keys: readonly string[];
  readonly source: Record<string, unknown>;
  readonly emitterOf: (key: string) => JsonEmitter;
}

/** The global object as the yield to the event loop looks at it: not every engine has a scheduler. */
export interface GlobalWithScheduler {
  scheduler?: PageScheduler;
}

export interface PageScheduler {
  yield?: () => Promise<void>;
}
