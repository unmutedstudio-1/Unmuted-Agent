import { db } from "@/lib/supabase";
import { Chevron } from "@/components/ui";
import { approveExperiment } from "./experiment-actions";

const LABEL: Record<string, string> = {
  email_1_subject: "Email 1 subject line", email_1_cta: "Email 1 call to action", x_dm: "X DM", li_message: "LinkedIn message",
};
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 1000) / 10}%` : "n/a");

/** 10.4: the running test, the next one waiting for approval, and past winners. */
export default async function Experiments() {
  const { data } = await db().from("experiments").select("*").order("created_at", { ascending: true });
  const rows = (data ?? []) as any[];
  if (!rows.length) return <p className="up-mute mt-4 text-[0.92rem]">No tests yet.</p>;
  return (
    <div className="mt-4 space-y-3">
      {rows.map((e) => (
        <div key={e.id} className="up-card p-5" style={{ borderRadius: 22 }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium">{LABEL[e.element] ?? e.element}</p>
            <span className={`up-pill ${e.status === "running" ? "up-pill-accent" : ""}`}>
              {e.status === "running" ? (e.started_at ? "Running" : "Starts with the first email") : e.status === "planned" ? "Waiting for your OK" : `Done · ${e.winner ? `${e.winner.toUpperCase()} won` : "no winner"}`}
            </span>
          </div>
          {e.status === "planned" ? (
            <form action={approveExperiment} className="mt-3">
              <input type="hidden" name="id" value={e.id} />
              <p className="up-mute text-[0.85rem]">A (today): {e.variant_a}</p>
              <label className="mt-3 block">
                <span className="up-mute text-[0.85rem]">B (drafted by the agent, edit if you like)</span>
                <input name="variant_b" defaultValue={e.variant_b} className="up-input mt-1.5" />
              </label>
              <button className="up-btn up-btn-light mt-4 px-5 py-2.5 text-[0.92rem]">Start this test <Chevron /></button>
            </form>
          ) : (
            <div className="mt-2 text-[0.9rem]">
              <p><span className="up-mute">A:</span> {e.variant_a}</p>
              <p><span className="up-mute">B:</span> {e.variant_b}</p>
              <p className="up-mute mt-2">
                A {e.sends_a} sent, {e.replies_a} replied ({pct(e.replies_a, e.sends_a)}) · B {e.sends_b} sent, {e.replies_b} replied ({pct(e.replies_b, e.sends_b)}).
                {" "}A winner needs 100 founders per version and a clear lead.
              </p>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
