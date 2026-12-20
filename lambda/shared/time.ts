// Units of time, shared by every package. The code counts in seconds; JavaScript's
// clock in milliseconds.

export const MS_PER_SECOND = 1000;
export const MINUTE = 60, HOUR = 3600, DAY = 86400;

/** A date in seconds since 1970; 0 if there is none */
export function secondsOf(date: Date | undefined): number {
  return (date?.getTime() ?? 0) / MS_PER_SECOND;
}
