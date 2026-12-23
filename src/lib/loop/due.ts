// Which loop jobs should start now. The hourly reply-watcher asks this, because Trigger.dev's plan allows
// 10 timed jobs and all 10 are in use. It runs at half past each hour in New York.
import { easternDay, nextMonday } from "../../../web/lib/loop-rules";
import { loopBlocked } from "./poster";

const at = (now: Date, timeZone: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone, weekday: "short", hour: "2-digit", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now).map((x) => [x.type, x.value]));
  return { hour: Number(p.hour), weekday: p.weekday, day: `${p.year}-${p.month}-${p.day}` };
};

/** post: today's posts, from the 7:30 New York run. Trigger.dev can start it 25 minutes late and the first
 *  post goes at 9:00, so it starts early and sleeps. Later hours catch a switch turned on
 *  during the day. friday: next week's writing, from 7:00 on Friday in India. Each starts once: the caller
 *  uses the day or week as the key. */
export function dueLoopJobs(now: Date, s: Record<string, unknown>): { post: string | null; friday: string | null } {
  const ny = at(now, "America/New_York"), india = at(now, "Asia/Kolkata");
  return {
    post: !loopBlocked(s) && ny.hour >= 7 && ny.hour < 19 ? easternDay(now) : null,
    friday: s.loop_friday_on === true && s.pause_everything !== true && india.weekday === "Fri" && india.hour >= 7 && india.hour < 12 ? nextMonday(india.day) : null,
  };
}
