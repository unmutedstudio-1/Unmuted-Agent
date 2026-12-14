// Calendar rules from spec sections 4.2, 4.5 and 10.3. Dates are plain YYYY-MM-DD in IST.

export type Ymd = string;

const toDate = (d: Ymd) => new Date(`${d}T00:00:00Z`);
const fmt = (d: Date): Ymd => d.toISOString().slice(0, 10);
export const addDays = (d: Ymd, n: number): Ymd => { const x = toDate(d); x.setUTCDate(x.getUTCDate() + n); return fmt(x); };
export const weekday = (d: Ymd) => toDate(d).getUTCDay(); // 0 Sun .. 6 Sat
const isWorking = (d: Ymd) => ![0, 6].includes(weekday(d));

export function todayIst(at: Date = new Date()): Ymd {
  return fmt(new Date(at.getTime() + 5.5 * 3600 * 1000));
}

/** Day n of a sequence (day 1 = start), counting Monday to Friday only. */
export function workingDay(start: Ymd, n: number): Ymd {
  let d = start;
  let count = 1;
  while (count < n) { d = addDays(d, 1); if (isWorking(d)) count++; }
  return d;
}

export type PauseWindow = { start: Ymd; end: Ymd; resume: Ymd };

/** The next batch start day after `from`: Monday to Thursday only (spec 4.1), and never a
 *  start whose 10 working days would reach the holiday pause (spec 4.5). The first batch
 *  after the pause starts on its resume day (Monday Jan 4, 2027). */
export function nextBatchStart(from: Ymd, pause?: PauseWindow): Ymd {
  const startable = (d: Ymd) => [1, 2, 3, 4].includes(weekday(d));
  let d = addDays(from, 1);
  for (;;) {
    while (!startable(d)) d = addDays(d, 1);
    if (!pause || workingDay(d, 10) < pause.start || d > pause.end) return d;
    d = pause.resume > d ? pause.resume : addDays(d, 1);
  }
}

/** Email due dates (spec 4.2): email 1 on day 2, email 2 three working days later (day 5),
 *  email 3 five working days after that (day 10). nextBatchStart keeps them out of the pause. */
export function emailDates(start: Ymd): Ymd[] {
  return [workingDay(start, 2), workingDay(start, 5), workingDay(start, 10)];
}

/** The first Monday after `after` with fewer than `maxPerWeek` pilots booked (spec 10.3). */
export function pilotMonday(after: Ymd, booked: Record<Ymd, number>, maxPerWeek: number): Ymd {
  let d = addDays(after, 1);
  while (weekday(d) !== 1) d = addDays(d, 1);
  while ((booked[d] ?? 0) >= maxPerWeek) d = addDays(d, 7);
  return d;
}

/** "Monday January 11" */
export function longDate(d: Ymd): string {
  return toDate(d).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
}
/** "January 11" */
export function monthDay(d: Ymd): string {
  return toDate(d).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
}

/** The plan page's "Your two weeks" timeline (spec 6.2 block 6). Day 1 = the pilot Monday. */
export function pilotTimeline(monday: Ymd) {
  return {
    kit_ships: monday,
    first_recording: addDays(monday, 3),   // Thursday of week 1
    first_live: addDays(monday, 7),        // the next Monday
    recap: workingDay(monday, 10),         // working day 10 (Friday of week 2)
    // Day 14 counting the Monday as day 1 is a Sunday, so the rollover moves to the next
    // weekday: the Monday after the two weeks (Abhinav, Dec 14).
    rolls_over: addDays(monday, 14),
  };
}
