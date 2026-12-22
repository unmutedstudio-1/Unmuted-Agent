// Which finished scripts go in which week (Abhinav's strategy page). Weeks that aren't here are written fresh.
import library from "../../../content/loop/library.json";

export type Script = { key: string; body: string; note: string | null; format: "tutorial" | "advice"; title: string; caption?: string; graphics?: string[]; screens?: string[]; giveaway?: string };
export type Post = { topic: string | null; picture: string | null; body: string; note: string | null };
export const LIB = library as unknown as { scripts: Script[]; x: Post[][]; linkedin: Post[] };
export const script = (key: string) => LIB.scripts.find((s) => s.key === key)!;

type Plan = { scripts: [string | null, string | null, string | null]; x?: Post[][]; linkedin?: Post[] };
export const PLAN: Record<string, Plan> = {
  "2027-01-04": { scripts: ["checker", "once", "pick"], x: LIB.x, linkedin: LIB.linkedin.slice(0, 4) },
  "2027-01-11": { scripts: ["levels", "piles", "fourtimes"], linkedin: LIB.linkedin.slice(4) },
  "2027-01-18": { scripts: ["research", "human", "notool"] },
  "2027-01-25": { scripts: ["nightshift", null, "yourname"] },   // the second tutorial that week is a carousel: made by hand
};
export const carouselWeek = (week: string) => week >= "2027-01-25" && Math.round((Date.parse(week) - Date.parse("2027-01-25")) / 604800_000) % 2 === 0;
