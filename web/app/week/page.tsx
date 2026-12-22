import { Suspense } from "react";
import Link from "next/link";
import { requireOwner } from "@/lib/auth";
import { currentWeek, FIRST_WEEK, goodWeek, loadWeek, making, review } from "@/lib/loop";
import { LATE_MIN, plusDays } from "@/lib/loop-rules";
import { em } from "@/components/ui";
import { Nav } from "@/components/Nav";
import Card from "./Card";
import { Refresh, WriteButton } from "./Live";

// The Unmuted Loop: one week of posts and scripts, read and approved here. Nothing goes out without a yes.

const dayName = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
const short = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

async function Body({ searchParams }: { searchParams: Promise<{ week?: string; show?: string }> }) {
  const q = await searchParams;
  await requireOwner();
  const week = goodWeek(q.week) ?? currentWeek();
  const w = await loadWeek(week);
  const left = q.show === "left";
  const days = Array.from({ length: 7 }, (_, k) => plusDays(week, k));
  const missing = w.total - w.items.length;
  const now = Date.now();

  return (
    <main className="mx-auto w-full max-w-[820px] px-5 pb-28 pt-10 sm:pt-16">
      <Refresh on={w.busy} />
      <h1 className="up-display up-rise text-[clamp(2rem,4.6vw,2.8rem)] leading-[1.02]">Your week. {em("Nothing goes out without your yes.")}</h1>
      <div className="mt-6 flex flex-wrap items-center gap-2">
        {week > FIRST_WEEK && <Link href={`/week?week=${plusDays(week, -7)}`} className="up-btn up-btn-ghost px-4 py-2 text-[0.9rem]">← {short(plusDays(week, -7))}</Link>}
        <span className="up-pill up-pill-accent">{short(week)} to {short(plusDays(week, 6))}</span>
        <Link href={`/week?week=${plusDays(week, 7)}`} className="up-btn up-btn-ghost px-4 py-2 text-[0.9rem]">{short(plusDays(week, 7))} →</Link>
      </div>

      <div className="up-card mt-6 p-5 sm:p-6" style={{ borderRadius: 24 }}>
        <p className="up-display text-[1.7rem]">{w.approved} of {w.total} approved</p>
        <div className="up-bar mt-3"><span style={{ width: `${(w.approved / w.total) * 100}%` }} /></div>
        <p className="up-mute mt-3 text-[0.92rem]">{w.posting ? "Approved X and LinkedIn posts go out at their times." : "Posting is off, so approved posts wait. Turn it on in Settings."} Instagram is posted by hand.</p>
        {w.message && <p className="mt-3 text-[0.95rem]" role="status">{w.message}{w.writing ? "..." : ""}</p>}
        {missing > 0 && <div className="mt-5"><WriteButton week={week} busy={w.writing} label={w.items.length ? `Write the missing ${missing}` : "Write the week"}
          cost={week === FIRST_WEEK ? "Free: this week uses your finished posts and scripts." : "Costs about 50 cents to $1, and stops at $2."} /></div>}
        {!!w.items.length && <div className="mt-5 flex flex-wrap items-center gap-2 text-[0.9rem]">
          <Link href={`/week?week=${week}${left ? "" : "&show=left"}`} className="up-btn up-btn-ghost px-4 py-2 text-[0.9rem]">{left ? "Show all" : "Show only what needs me"}</Link>
          <Link href={`/giveaways?week=${week}`} className="up-btn up-btn-ghost px-4 py-2 text-[0.9rem]">Files</Link>
          {Number(w.row?.cost_usd ?? 0) > 0 && <span className="up-mute">Writing cost ${Number(w.row!.cost_usd).toFixed(2)}</span>}
        </div>}
      </div>

      {days.map((d) => {
        const items = w.items.filter((i) => i.day === d && (!left || i.status !== "approved"));
        if (!items.length) return null;
        return (
          <section key={d} className="mt-12">
            <h2 className="up-display text-[1.5rem]">{dayName(d)}</h2>
            <div className="mt-4 space-y-4">{items.map((i) => { const r = review(i, w.files), f = w.files.find((x) => x.item_id === i.id) ?? null; return <Card key={i.id} i={i} file={f} fileMaking={!!f && making(f)} {...r} past={now - Date.parse(i.slot_at) > LATE_MIN * 60_000} />; })}</div>
          </section>
        );
      })}
      {left && w.approved === w.total && <p className="mt-10">All done. Every post and script has your yes.</p>}
    </main>
  );
}

export default function Week({ searchParams }: { searchParams: Promise<{ week?: string; show?: string }> }) {
  return <><Nav active="week" /><Suspense fallback={<p className="up-mute mx-auto max-w-[820px] px-5 pt-16">Loading…</p>}><Body searchParams={searchParams} /></Suspense></>;
}
