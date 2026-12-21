import { Suspense } from "react";
import { io } from "next/cache";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/supabase";
import { shortDate } from "@/lib/stages";
import { em, Chevron } from "@/components/ui";
import { Nav } from "@/components/Nav";
import { pilotDecision, pilotEmail } from "./actions";

// Founders who paid: where each one is in their two weeks, and the emails waiting for Abhinav's OK.

const DAY: Record<string, string> = { profile: "Day 2", posts: "Day 3", videos: "Day 5", scripts: "Day 7", recap: "Day 12" };

function dayOf(p: any): number | null {
  if (!p.booked_start) return null;
  const tz = p.booking_time_zone || "America/Los_Angeles";
  const d = (x: Date) => { try { return new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(x); } catch { return x.toISOString().slice(0, 10); } };
  return Math.round((Date.parse(d(new Date())) - Date.parse(d(new Date(p.booked_start)))) / 86400000) + 1;
}

function stateOf(p: any): string {
  if (p.duplicate_of) return p.refunded ? "Second payment, refunded" : "Paid twice: refund this one in Stripe";
  if (p.refunded) return "Refunded";
  if (p.refund_requested_at) return "Asked for a refund: do it in Stripe";
  if (p.decision === "stay") return "Staying";
  if (p.decision === "stop") return "Stopped";
  const n = dayOf(p);
  if (n === null) return "Paid, call not booked yet";
  return n < 1 ? "Call booked" : `Day ${n}`;
}

async function Body({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  await requireOwner();
  await io();
  const q = await searchParams;
  const sb = db();
  const [{ data: pilots }, { data: on }] = await Promise.all([
    sb.from("pilots").select("*,founder:founders(first_name,last_name,company,slug),emails:pilot_emails(*)").order("paid_at", { ascending: false }).limit(60),
    sb.from("settings").select("value").eq("key", "pilot_emails_on").single(),
  ]);
  const rows = (pilots ?? []) as any[];
  const waiting = rows.reduce((n, p) => n + p.emails.filter((e: any) => e.status === "draft").length, 0);
  return (
    <main className="mx-auto w-full max-w-[860px] px-5 pb-28 pt-10 sm:pt-16">
      <h1 className="up-display up-rise text-[clamp(2rem,4.6vw,2.8rem)] leading-[1.02]">
        Pilots. {em(waiting ? `${waiting} email${waiting === 1 ? "" : "s"} waiting for your OK.` : rows.length ? "Nothing waiting for you." : "None yet.")}
      </h1>
      <p className="up-mute mt-3">Founders who paid. The welcome, reminders and dates send by themselves; emails that carry work wait here for you.</p>
      {on?.value !== true && <p className="mt-5 rounded-[16px] p-4 text-[0.92rem]" style={{ background: "var(--you-bg)" }}>Pilot emails are off, so real founders get none of these. Turn them on in Settings once the new pilot pages are live.</p>}
      {q.saved && <p className="up-pill up-pill-accent mt-5">✓ {q.saved}</p>}
      {q.error && <p className="mt-5" style={{ color: "var(--you-fg)" }}>{q.error}</p>}

      <div className="mt-8 space-y-6">
        {rows.map((p) => {
          const name = [p.founder?.first_name, p.founder?.last_name].filter(Boolean).join(" ") || p.customer_name || p.customer_email || "A founder";
          const company = p.founder?.company ?? p.company;
          const emails = [...p.emails].sort((a: any, b: any) => a.id - b.id);
          const open = emails.filter((e: any) => e.status === "draft");
          const rest = emails.filter((e: any) => e.status !== "draft");
          const live = !p.refunded && !p.duplicate_of && !p.refund_requested_at;
          return (
            <article key={p.id} className="up-card p-5 sm:p-7" style={{ borderRadius: 28 }}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="up-display text-[1.4rem]">{name}</span>
                {company && <span className="up-mute">· {company}</span>}
                {p.is_test && <span className="up-pill px-2 py-0 text-[0.72rem]">Test</span>}
                <span className="up-pill up-pill-accent ml-auto">{stateOf(p)}</span>
              </div>
              <p className="up-mute mt-2 text-[0.88rem]">
                Paid {shortDate(p.paid_at)} · {p.customer_email ?? "no email"}
                {p.booked_start && ` · call ${new Date(p.booked_start).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })} IST`}
              </p>
              {p.intake && (
                <details className="mt-3 text-[0.92rem]">
                  <summary className="cursor-pointer">Their answers</summary>
                  <dl className="mt-2 space-y-2">
                    {Object.entries(p.intake).filter(([, v]) => typeof v === "string" && v).map(([k, v]) => (
                      <div key={k}><dt className="up-mute text-[0.82rem]">{k.replace(/_/g, " ")}</dt><dd className="whitespace-pre-wrap">{String(v)}</dd></div>
                    ))}
                  </dl>
                </details>
              )}

              {open.map((e: any) => (
                <form key={`${e.id}-${e.updated_at}`} action={pilotEmail} className="mt-5 rounded-[20px] p-4" style={{ boxShadow: "inset 0 0 0 1px var(--line)" }}>
                  <input type="hidden" name="id" value={e.id} />
                  <p className="text-[0.84rem] font-medium">{DAY[e.key] ?? e.key} · needs your OK</p>
                  <input name="subject" aria-label="Subject" defaultValue={e.subject} className="up-input mt-3" />
                  <textarea name="body" aria-label="Email" defaultValue={e.body} rows={Math.min(20, e.body.split("\n").length + 3)} className="up-input mt-2 leading-relaxed" />
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button name="mode" value="approve" className="up-btn up-btn-light px-5 py-2.5">Approve <Chevron /></button>
                    <button name="mode" value="save" className="up-btn up-btn-ghost px-5 py-2.5">Save draft</button>
                    <button name="mode" value="skip" className="up-btn up-btn-ghost px-5 py-2.5" style={{ color: "var(--you-fg)" }}>Don't send</button>
                  </div>
                </form>
              ))}

              {rest.length > 0 && (
                <ul className="mt-5">
                  {rest.map((e: any) => (
                    <li key={e.id} className="up-line flex flex-wrap items-center gap-2 py-2.5 text-[0.9rem]">
                      <span>{e.subject}</span>
                      <span className="up-mute ml-auto">{e.status === "sent" ? `sent ${shortDate(e.sent_at)}` : e.status === "approved" ? `approved, goes out ${DAY[e.key] ?? "soon"}` : e.status === "skipped" ? "not sending" : e.status === "failed" ? "failed, trying again" : "sending"}</span>
                      {(e.status === "approved" || e.status === "skipped") && (
                        <form action={pilotEmail}><input type="hidden" name="id" value={e.id} /><button name="mode" value="undo" className="up-btn up-btn-ghost px-3 py-1 text-[0.82rem]">Undo</button></form>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {live && p.booked_start && (
                <form action={pilotDecision} className="mt-6 flex flex-wrap items-center gap-2 pt-5" style={{ boxShadow: "inset 0 1px 0 var(--line)" }}>
                  <input type="hidden" name="id" value={p.id} />
                  <span className="up-mute mr-1 text-[0.88rem]">After the pilot:</span>
                  {p.decision ? <button name="decision" value="" className="up-btn up-btn-ghost px-4 py-1.5 text-[0.88rem]">Clear &quot;{p.decision}&quot;</button> : (
                    <>
                      <button name="decision" value="stay" className="up-btn up-btn-ghost px-4 py-1.5 text-[0.88rem]">They&apos;re staying</button>
                      <button name="decision" value="stop" className="up-btn up-btn-ghost px-4 py-1.5 text-[0.88rem]">They&apos;re stopping</button>
                    </>
                  )}
                </form>
              )}
            </article>
          );
        })}
      </div>
    </main>
  );
}

export default function Pilots({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  return (
    <>
      <Nav active="pilots" />
      <Suspense fallback={<p className="up-mute mx-auto max-w-[860px] px-5 pt-16">Loading…</p>}>
        <Body searchParams={searchParams} />
      </Suspense>
    </>
  );
}
