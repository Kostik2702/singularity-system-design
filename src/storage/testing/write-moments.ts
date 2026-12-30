export type When = 'before the write' | 'after the write';

export const WHEN: When[] = ['before the write', 'after the write'];

export interface Moment {
  when: When;
  file: string;
}
