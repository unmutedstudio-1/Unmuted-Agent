// The six stages Abhinav sees on Contacted, mapped from founders.status.
export type Stage = "in_sequence" | "replied" | "interested" | "call" | "pilot_paid" | "lost";

export const STAGES: { key: Stage; label: string }[] = [
  { key: "in_sequence", label: "In sequence" },
  { key: "replied", label: "Replied" },
  { key: "interested", label: "Interested" },
  { key: "call", label: "Call booked" },
  { key: "pilot_paid", label: "Pilot paid" },
  { key: "lost", label: "Lost" },
];

const MAP: Record<string, { stage: Stage; note?: string }> = {
  queued: { stage: "in_sequence" }, active: { stage: "in_sequence" }, finished: { stage: "in_sequence", note: "sequence ended, no reply" },
  replied: { stage: "replied" }, not_now: { stage: "replied", note: "not now" },
  interested: { stage: "interested" }, call: { stage: "call" },
  pilot_paid: { stage: "pilot_paid" }, client: { stage: "pilot_paid", note: "client" },
  lost: { stage: "lost" }, do_not_contact: { stage: "lost", note: "asked to stop" }, held: { stage: "in_sequence", note: "held" },
};

export function stageOf(status: string): { stage: Stage; label: string; note?: string } {
  const m = MAP[status] ?? { stage: "in_sequence" as Stage };
  return { ...m, label: STAGES.find((s) => s.key === m.stage)!.label };
}

export const batchLabel = (group: string | null) => (group === "w27" ? "W27" : "after Demo Day");
export const CHANNEL_LABEL: Record<string, string> = { email: "Email", linkedin: "LinkedIn", x: "X", plan_page: "Plan page" };
export const planUrl = (slug: string | null) => (slug ? `https://www.unmutedstudio.com/plan/${slug}?me=1` : null);

export function shortDate(iso: string | null) {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "Asia/Kolkata" });
}
export function dateTime(iso: string | null) {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
}
