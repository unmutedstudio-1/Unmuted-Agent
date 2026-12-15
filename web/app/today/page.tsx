import { Suspense } from "react";
import Link from "next/link";
import { requireOwner } from "@/lib/auth";
import { loadToday } from "@/lib/today";
import { Chevron, em } from "@/components/ui";
import { Nav } from "@/components/Nav";
import Replies from "./Replies";
import Rechecks from "./Rechecks";
import Posts from "./Posts";
import { loadVeto } from "@/lib/content-posts";

// Spec 7.8: the dashboard's home. Money, replies, calls, the Send Desk, warm founders, this week,
// posts, and problems only when something is broken.

const usd = (n: number) => `$${n.toLocaleString("en-US")}`;

function ago(iso: string) {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 60 ? `${Math.max(1, m)} min ago` : `${Math.round(m / 60)}h ago`;
}

function Eyebrow({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-center gap-3 text-[0.8rem] font-medium up-mute">
      <span className="h-px w-8" style={{ background: "var(--line-strong)" }} />{children}
    </p>
  );
}

async function Body() {
  await requireOwner();
  const [t, veto] = await Promise.all([loadToday(), loadVeto()]);
  const pct = Math.min(100, (t.money.now / Math.max(1, t.money.goal)) * 100);
  const date = new Date(`${t.today}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });

  return (
    <main className="mx-auto w-full max-w-[760px] px-5 pb-28 pt-10 sm:pt-16">
      <p className="flex items-center gap-3 text-[0.8rem] font-medium up-mute">
        <span className="up-serif text-[1.05rem] up-accent">{date}</span>
      </p>
      <h1 className="up-display up-rise mt-3 text-[clamp(2rem,4.6vw,2.8rem)] leading-[1.02]">
        {t.doneForToday ? <>Done for today. {em("Nothing needs you.")}</> : <>Today. {em(t.desk.replies.length ? "Replies first." : "Here's what needs you.")}</>}
      </h1>

      {/* 8. Problems: only when something is broken */}
      {t.problems.length > 0 && (
        <section className="up-card mt-8 p-5 sm:p-6" style={{ boxShadow: "inset 0 0 0 1px var(--you-fg)" }}>
          <p className="font-medium" style={{ color: "var(--you-fg)" }}>{t.problems.length === 1 ? "1 problem" : `${t.problems.length} problems`}</p>
          <ul className="mt-2 space-y-3">
            {t.problems.map((p, k) => (
              <li key={k} className="text-[0.92rem]"><span className="font-medium">{p.title}</span><br /><span className="up-mute">{p.fix}</span></li>
            ))}
          </ul>
        </section>
      )}

      {/* 1. Money */}
      <section className="mt-10">
        <Eyebrow>Money this month</Eyebrow>
        <p className="up-display mt-3 text-[clamp(2.2rem,6vw,3.4rem)] leading-none">{usd(t.money.now)} <span className="up-mute text-[0.45em]">of {usd(t.money.goal)}</span></p>
        <div className="up-bar mt-4"><span style={{ width: `${pct}%` }} /></div>
        <p className="up-mute mt-2 text-[0.88rem]">
          {t.money.clients} client{t.money.clients === 1 ? "" : "s"} at {usd(t.money.clientMonthly)} a month · {t.money.pilotsMonth} pilot{t.money.pilotsMonth === 1 ? "" : "s"} paid this month at {usd(t.money.pilotPrice)}
        </p>
      </section>

      {/* 2. Reply now */}
      <Replies replies={t.desk.replies} />

      {/* 8.8: Recheck today */}
      <Rechecks items={t.rechecks} />

      {/* 3. Calls today */}
      <section className="mt-12">
        <Eyebrow>Calls</Eyebrow>
        {t.calls.length ? (
          <ul className="mt-3">
            {t.calls.map((c, k) => (
              <li key={k} className="up-line flex flex-wrap items-center justify-between gap-2 py-3">
                <span className="font-medium">{c.name} <span className="up-mute">· {c.company}</span></span>
                {c.planUrl && <a href={c.planUrl} target="_blank" rel="noopener" className="up-btn up-btn-ghost px-3.5 py-1.5 text-[0.88rem]">Their plan</a>}
              </li>
            ))}
          </ul>
        ) : <p className="up-mute mt-3 text-[0.92rem]">No calls booked.</p>}
        <p className="up-mute mt-2 text-[0.82rem]">Cal.com isn&apos;t connected yet, so call times don&apos;t show here.</p>
      </section>

      {/* 4. Send Desk */}
      <section className="up-card mt-12 flex flex-wrap items-center justify-between gap-4 p-6" style={{ borderRadius: 24 }}>
        <div>
          <Eyebrow>Send Desk</Eyebrow>
          <p className="up-display mt-2 text-[1.7rem] leading-tight">
            {t.deskCount ? <>{t.deskCount} action{t.deskCount === 1 ? "" : "s"}, {em(`about ${t.deskMinutes} min`)}</> : <>Nothing due. {em("All clear.")}</>}
          </p>
          {(t.desk.paused.everything || t.desk.paused.desk) && <p className="up-mute mt-1 text-[0.85rem]">The desk is paused: preview only.</p>}
        </div>
        <Link href="/desk" className="up-btn up-btn-light px-6 py-3">{t.deskCount ? "Start" : "Open"} <Chevron /></Link>
      </section>

      {/* 5. Warm now */}
      <section className="mt-12">
        <Eyebrow>Warm now · last 24 hours</Eyebrow>
        {t.warm.length ? (
          <ul className="mt-3">
            {t.warm.map((w, k) => (
              <li key={k} className="up-line flex flex-wrap items-center justify-between gap-2 py-3 text-[0.94rem]">
                <span>
                  <span className="font-medium">{w.who}</span>{w.company && <span className="up-mute"> · {w.company}</span>}
                  <span className="up-mute"> {w.what} · {ago(w.at)}</span>
                  {w.test && <span className="up-pill up-pill-you ml-2">Test</span>}
                </span>
                {w.planUrl && <a href={w.planUrl} target="_blank" rel="noopener" className="up-btn up-btn-ghost px-3.5 py-1.5 text-[0.88rem]">Their plan</a>}
              </li>
            ))}
          </ul>
        ) : <p className="up-mute mt-3 text-[0.92rem]">Nobody new in the last 24 hours.</p>}
      </section>

      {/* 6. This week */}
      <section className="mt-12">
        <Eyebrow>This week</Eyebrow>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {t.week.map((w) => (
            <div key={w.label} className="up-card p-4" style={{ borderRadius: 20 }}>
              <p className="up-mute text-[0.8rem]">{w.label}</p>
              <p className="up-display mt-1 text-[1.5rem] leading-tight">{w.value.split(" ")[0]}</p>
              <p className="up-mute text-[0.78rem]">{w.value.split(" ").slice(1).join(" ")}{w.target ? `${w.value.includes(" ") ? " · " : ""}target ${w.target}` : ""}</p>
              {w.ok !== null && <span className={`up-pill mt-2 ${w.ok ? "up-pill-accent" : ""}`}>{w.ok ? "On target" : "Below target"}</span>}
            </div>
          ))}
        </div>
      </section>

      {/* 7. Posts */}
      <section className="mt-12">
        <Eyebrow>Posts</Eyebrow>
        <Posts veto={veto} />
      </section>

      {/* Section 12: the latest Friday report */}
      <section className="mt-12">
        <Eyebrow>Friday report</Eyebrow>
        {t.report ? (
          <details className="up-card mt-3 p-5" style={{ borderRadius: 22 }}>
            <summary className="cursor-pointer font-medium">Week ending {t.report.weekEnd}</summary>
            <pre className="mt-4 whitespace-pre-wrap text-[0.86rem] leading-relaxed" style={{ fontFamily: "inherit" }}>{t.report.text}</pre>
          </details>
        ) : <p className="up-mute mt-3 text-[0.92rem]">The first report arrives on Friday at 6 PM.</p>}
      </section>
    </main>
  );
}

export default function TodayPage() {
  return (
    <>
      <Nav active="today" />
      <Suspense fallback={<p className="up-mute mx-auto max-w-[760px] px-5 pt-16">Loading today…</p>}>
        <Body />
      </Suspense>
    </>
  );
}
