export type JsonEmitter = (value: unknown, depth: number) => string;

/** The global object as the yield to the event loop looks at it: not every engine has a scheduler. */
export interface GlobalWithScheduler {
  scheduler?: PageScheduler;
}

export interface PageScheduler {
  yield?: () => Promise<void>;
}
