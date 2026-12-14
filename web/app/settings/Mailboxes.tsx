import { db } from "@/lib/supabase";
import { Chevron } from "@/components/ui";
import { addMailbox, mailboxAction } from "./mailbox-actions";

type Box = {
  address: string; from_name: string; daily_cap: number; cold_start: string | null; paused: boolean; auto_paused: boolean;
  paused_reason: string | null; last_check_at: string | null; last_check_error: string | null; seed_status: string | null;
};

const ist = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

/** Same rule as the sender: 5, 8, 12, 15 email 1s a day over two weeks of working days, then the cap. */
function coldCap(b: Box, ramp: number[], today: string): { cap: number; note: string } {
  if (!b.cold_start) return { cap: Math.min(b.daily_cap, ramp[0]), note: "warmup starts with its first email 1" };
  let wd = 0;
  for (let d = new Date(`${b.cold_start}T00:00:00Z`); d.toISOString().slice(0, 10) < today; d.setUTCDate(d.getUTCDate() + 1)) {
    if (![0, 6].includes(d.getUTCDay())) wd++;
  }
  if (wd >= 10) return { cap: b.daily_cap, note: "warmed up" };
  return { cap: Math.min(b.daily_cap, ramp[Math.min(ramp.length - 1, Math.floor((wd * ramp.length) / 10))]), note: `warmup day ${wd + 1} of 10` };
}

function Hidden({ address, what }: { address: string; what: string }) {
  return (<><input type="hidden" name="address" value={address} /><input type="hidden" name="what" value={what} /></>);
}

export default async function Mailboxes({ ramp }: { ramp: number[] }) {
  const today = todayIst();
  const { data } = await db().from("mailboxes").select("*").order("address");
  const boxes = (data ?? []) as Box[];
  const { data: sent } = await db().from("email_log").select("mailbox").eq("kind", "email_1").eq("is_test", false).is("error", null)
    .gte("at", `${today}T00:00:00+05:30`);
  const sentBy: Record<string, number> = {};
  for (const r of sent ?? []) sentBy[r.mailbox] = (sentBy[r.mailbox] ?? 0) + 1;

  return (
    <div id="mailboxes">
      {boxes.length === 0 ? (
        <p className="up-mute mt-4 text-[0.92rem]">No sending mailbox yet. Add one below once it exists in Google Workspace.</p>
      ) : (
        <ul className="mt-4">
          {boxes.map((b) => {
            const c = coldCap(b, ramp, today);
            const state = b.auto_paused ? "Auto-paused" : b.paused ? "Paused" : "Sending";
            return (
              <li key={b.address} className="up-line py-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-medium">{b.from_name} &lt;{b.address}&gt;</p>
                    <p className="up-mute mt-1 text-[0.9rem]">
                      Email 1s today: {sentBy[b.address] ?? 0} of {c.cap} ({c.note}). Follow-ups always go first.
                    </p>
                  </div>
                  <span className={`up-pill ${state === "Sending" ? "up-pill-accent" : state === "Auto-paused" ? "up-pill-you" : ""}`}>{state}</span>
                </div>
                {b.paused_reason && <p className="mt-2 text-[0.9rem]" style={b.auto_paused ? { color: "var(--you-fg)" } : undefined}>{b.paused_reason}</p>}
                <p className="up-mute mt-2 text-[0.85rem]">
                  {b.last_check_at ? `Last read for replies ${ist(b.last_check_at)}${b.last_check_error ? `: ${b.last_check_error}` : ""}` : "Not read yet (connects with the Google setup)."}
                  {b.seed_status ? ` · Seed test: ${b.seed_status}` : ""}
                </p>
                <div className="mt-3 flex flex-wrap items-end gap-3">
                  <form action={mailboxAction}>
                    <Hidden address={b.address} what={b.paused || b.auto_paused ? "resume" : "pause"} />
                    <button className="up-btn up-btn-ghost px-4 py-2 text-[0.9rem]">{b.paused || b.auto_paused ? "Resume" : "Pause"}</button>
                  </form>
                  <form action={mailboxAction} className="flex items-end gap-2">
                    <Hidden address={b.address} what="cap" />
                    <label className="block w-28">
                      <span className="up-mute text-[0.8rem]">Daily cap (max 20)</span>
                      <input name="daily_cap" type="number" min={0} max={20} defaultValue={b.daily_cap} className="up-input mt-1" />
                    </label>
                    <button className="up-btn up-btn-ghost px-4 py-2 text-[0.9rem]">Save cap</button>
                  </form>
                  <form action={mailboxAction}>
                    <Hidden address={b.address} what="remove" />
                    <button className="up-btn up-btn-ghost px-4 py-2 text-[0.9rem]">Remove</button>
                  </form>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <form action={addMailbox} className="mt-8 grid gap-4 sm:grid-cols-3">
        <label className="block sm:col-span-2">
          <span className="up-mute text-[0.85rem]">Mailbox address (Google Workspace)</span>
          <input name="address" type="email" required placeholder="abhinav@yourdomain.com" className="up-input mt-1.5" />
        </label>
        <label className="block">
          <span className="up-mute text-[0.85rem]">From name</span>
          <input name="from_name" defaultValue="Abhinav" className="up-input mt-1.5" />
        </label>
        <label className="block">
          <span className="up-mute text-[0.85rem]">Daily cap for email 1 (max 20)</span>
          <input name="daily_cap" type="number" min={1} max={20} defaultValue={15} className="up-input mt-1.5" />
        </label>
        <label className="flex items-center gap-2 sm:col-span-2 sm:mt-6">
          <input name="warmed" type="checkbox" />
          <span className="text-[0.92rem]">Already warmed up (skip the 5, 8, 12, 15 ramp)</span>
        </label>
        <div className="sm:col-span-3">
          <button className="up-btn up-btn-light px-6 py-3.5">Add mailbox <Chevron /></button>
          <p className="up-mute mt-2 text-[0.85rem]">New mailboxes start paused. Press Resume when its warmup and DNS are ready.</p>
        </div>
      </form>
    </div>
  );
}
