import { Suspense } from "react";
import { requireOwner } from "@/lib/auth";
import { settingsMap } from "@/lib/queue";
import { db } from "@/lib/supabase";
import { Chevron, em } from "@/components/ui";
import { Nav } from "@/components/Nav";
import Switch from "./Switch";
import { saveForm } from "./actions";
import Mailboxes from "./Mailboxes";
import Experiments from "./Experiments";


const KEYS = ["email_paused", "email1_opener", "content_paused", "send_desk_paused", "linkedin_notes_enabled", "pause_everything",
  "cap_linkedin_requests", "cap_x_follows", "cap_x_dms", "pilot_price_usd", "stripe_payment_link", "booking_link", "mailbox_warmup_ramp", "warmup_paused",
  "batch_picker_enabled", "batch_research_enabled", "content_posting", "plan_pages_live", "pilot_emails_on", "stay_payment_link", "loop_friday_on", "loop_posting_on"];

function Eyebrow({ n, children }: { n: string; children: React.ReactNode }) {
  return (
    <p className="flex items-center gap-3 text-[0.8rem] font-medium up-mute">
      <span className="up-serif text-[1.05rem] up-accent">{n}</span>
      <span className="h-px w-8" style={{ background: "var(--line-strong)" }} />{children}
    </p>
  );
}

function fmt(v: unknown) {
  if (v === true) return "on"; if (v === false) return "off"; if (v === null) return "blank";
  return typeof v === "string" ? v : JSON.stringify(v);
}

async function Body({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const q = await searchParams;
  await requireOwner();
  const s = await settingsMap(KEYS);
  const { data: log } = await db().from("settings_log").select("key,old_value,new_value,changed_by,changed_at")
    .neq("changed_by", "system").order("changed_at", { ascending: false }).limit(12);

  const field = (key: string, label: string, max?: number) => (
    <label className="block">
      <span className="up-mute text-[0.85rem]">{label}{max ? ` (spec max ${max})` : ""}</span>
      <input name={key} type="number" min={0} max={max} defaultValue={Number(s[key] ?? 0)} className="up-input mt-1.5" />
    </label>
  );

  return (
    <>
      <main className="mx-auto w-full max-w-[760px] px-5 pb-28 pt-10 sm:pt-16">
        <h1 className="up-display up-rise text-[clamp(2rem,4.6vw,2.8rem)] leading-[1.02]">Settings. {em("Only you change these.")}</h1>
        <p className="up-mute mt-3">Every change is logged with who made it and when.</p>
        {q.saved && <p className="up-pill up-pill-accent mt-4">✓ Saved</p>}
        {q.error && <p className="mt-4" style={{ color: "var(--you-fg)" }}>{q.error}</p>}

        <section className="mt-12">
          <Eyebrow n="01">Kill switches</Eyebrow>
          <div className="mt-4">
            <Switch k="pause_everything" value={s.pause_everything === true} danger title="Pause everything"
              help="Stops all email, posting and the Send Desk at once. Replies are still watched and alerted." />
            <Switch k="email_paused" value={s.email_paused !== false} invert title="Email sending"
              help='Off until you turn it on. Needs the email 1 opener set to "media_team" below.' />
            <Switch k="warmup_paused" value={s.warmup_paused === true} invert title="Mailbox warm-up"
              help="Daily emails between your own mailboxes and abhinav@unmutedstudio.com, 2 a day per mailbox rising to 10. Never emails founders." />
            <Switch k="send_desk_paused" value={s.send_desk_paused !== false} invert title="Send Desk"
              help="While off, the desk shows the queue as a preview and logs nothing." />
            <Switch k="loop_posting_on" value={s.loop_posting_on === true} title="Weekly posting"
              help="Sends the X and LinkedIn posts you approved on This week, at their times. X costs about 45 cents a week." />
            <Switch k="loop_friday_on" value={s.loop_friday_on === true} title="Friday writer"
              help="Every Friday at 7 AM it writes next week and makes its files. About 50 cents to $1 a week. Nothing goes out without your yes." />
            <Switch k="content_paused" value={s.content_paused !== false} invert title="Old daily writer"
              help="Writes tomorrow's X and LinkedIn posts at 9 PM, about $0.10 a day. They show on Today for the veto window. Turn off auto-posting in the old app first." />
            <Switch k="content_posting" value={s.content_posting === true} title="Old daily posting"
              help="Posts go out on schedule only while this and the content engine are on. Kill any post on Today before its time." />
            <Switch k="plan_pages_live" value={s.plan_pages_live === true} title="Plan pages are live"
              help="Turn on once unmutedstudio.com/plan works. Until then LinkedIn posts leave out the comment PLAN offer." />
            <Switch k="pilot_emails_on" value={s.pilot_emails_on === true} title="Pilot emails"
              help="Emails to founders who paid: welcome, reminders, their two weeks. Turn on once the new pilot pages are on unmutedstudio.com, because the emails link to them." />
            <Switch k="linkedin_notes_enabled" value={s.linkedin_notes_enabled === true} title="LinkedIn notes"
              help="Only with LinkedIn Premium. When on, the desk copies a note with each request." />
            <Switch k="batch_picker_enabled" value={s.batch_picker_enabled === true} title="Nightly batch picker"
              help="At 1 AM on weeknights, picks the next batch day's 20 founders: signal founders first, then W27, then F26. Picking is free." />
            <Switch k="batch_research_enabled" value={s.batch_research_enabled === true} title="Research the picks"
              help="Researches and writes each picked founder overnight, about $0.10 to $0.20 each. Keep off until early January." />
          </div>
        </section>

        <section className="mt-16">
          <Eyebrow n="02">Sending mailboxes</Eyebrow>
          <p className="up-mute mt-3 text-[0.92rem]">Plain text only, no tracking. Each email goes 7 to 9 AM in the founder's time zone, 2 to 6 minutes apart. A mailbox pauses itself on too many bounces, a spam rate of 0.1% or a seed email in spam, and tells you on Telegram.</p>
          <Mailboxes ramp={(s.mailbox_warmup_ramp as number[] | undefined) ?? [5, 8, 12, 15]} />
        </section>

        <form action={saveForm} className="mt-16">
          <Eyebrow n="03">Daily caps, price and links</Eyebrow>
          <div className="mt-6 grid gap-4 sm:grid-cols-3">
            {field("cap_linkedin_requests", "LinkedIn requests", 20)}
            {field("cap_x_follows", "X follows", 20)}
            {field("cap_x_dms", "X DMs", 10)}
          </div>
          <p className="up-mute mt-2 text-[0.85rem]">You can lower caps. Anything above the spec max is saved as the max.</p>

          <div className="mt-8 grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="up-mute text-[0.85rem]">Pilot price (USD)</span>
              <input name="pilot_price_usd" type="number" min={1} defaultValue={Number(s.pilot_price_usd ?? 1000)} className="up-input mt-1.5" />
            </label>
            <label className="block">
              <span className="up-mute text-[0.85rem]">Email 1 opener</span>
              <select name="email1_opener" defaultValue={s.email1_opener ?? ""} className="up-input mt-1.5">
                <option value="">Not set (email stays off)</option>
                <option value="media_team">media_team</option>
              </select>
            </label>
            <label className="block sm:col-span-2">
              <span className="up-mute text-[0.85rem]">Stripe payment link</span>
              <input name="stripe_payment_link" type="url" placeholder="https://buy.stripe.com/..." defaultValue={s.stripe_payment_link ?? ""} className="up-input mt-1.5" />
            </label>
            <label className="block sm:col-span-2">
              <span className="up-mute text-[0.85rem]">Cal.com booking link</span>
              <input name="booking_link" type="url" placeholder="https://cal.com/..." defaultValue={s.booking_link ?? ""} className="up-input mt-1.5" />
            </label>
            <label className="block sm:col-span-2">
              <span className="up-mute text-[0.85rem]">Month one payment link ($3,000, for founders who stay after the pilot)</span>
              <input name="stay_payment_link" type="url" placeholder="https://buy.stripe.com/..." defaultValue={s.stay_payment_link ?? ""} className="up-input mt-1.5" />
            </label>
          </div>
          <button className="up-btn up-btn-light mt-8 px-6 py-3.5">Save <Chevron /></button>
        </form>

        <section className="mt-16">
          <Eyebrow n="04">Tests</Eyebrow>
          <p className="up-mute mt-3 text-[0.92rem]">One test at a time, on one element. Each founder gets version A or B. Tests change wording only, never price, refund or capacity.</p>
          <Experiments />
        </section>

        <section className="mt-16">
          <Eyebrow n="05">Recent changes</Eyebrow>
          {(log ?? []).length === 0 ? (
            <p className="up-mute mt-4 text-[0.92rem]">No changes yet.</p>
          ) : (
            <ul className="mt-4">
              {(log ?? []).map((r, k) => (
                <li key={k} className="up-line flex flex-wrap justify-between gap-2 py-3 text-[0.9rem]">
                  <span><span className="font-medium">{r.key}</span> <span className="up-mute">{fmt(r.old_value)} → {fmt(r.new_value)}</span></span>
                  <span className="up-mute">{r.changed_by} · {new Date(r.changed_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </>
  );
}

export default function Settings({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  return (
    <>
      <Nav active="settings" />
      <Suspense fallback={<p className="up-mute mx-auto max-w-[760px] px-5 pt-16">Loading settings…</p>}>
        <Body searchParams={searchParams} />
      </Suspense>
    </>
  );
}
