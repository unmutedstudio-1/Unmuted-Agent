import { Suspense } from "react";
import Link from "next/link";
import { requireOwner } from "@/lib/auth";
import { currentWeek, FIRST_WEEK, goodWeek, isPast, loadWeek, making, review } from "@/lib/loop";
import { plusDays } from "@/lib/loop-rules";
import { em } from "@/components/ui";
import { Nav } from "@/components/Nav";
import Card from "./Card";
import { Refresh, WriteButton } from "./Live";

// The Unmuted Loop: one week of posts and scripts, read and approved here. Nothing goes out without a yes.

const dayName = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
const short = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

type Query = { week?: string; show?: string; on?: string };
const PLACES = [["", "All"], ["x", "X"], ["linkedin", "LinkedIn"], ["instagram", "Instagram"]] as const;
const SHOWS = [["", "Everything"], ["left", "Needs my yes"], ["approved", "Approved"]] as const;

async function Body({ searchParams }: { searchParams: Promise<Query> }) {
  const q = await searchParams;
  await requireOwner();
  const week = goodWeek(q.week) ?? currentWeek();
  const w = await loadWeek(week);
  const on = PLACES.find(([k]) => k === q.on)?.[0] ?? "", show = SHOWS.find(([k]) => k === q.show)?.[0] ?? "";
  const inPlace = (i: { platform: string }, k: string) => !k || i.platform === k;
  const inShow = (i: { status: string }, k: string) => !k || (i.status === "draft") === (k === "left");
  const link = (to: { week?: string; on?: string; show?: string }) => {
    const v = { week, on, show, ...to };
    return `/week?week=${v.week}${v.on ? `&on=${v.on}` : ""}${v.show ? `&show=${v.show}` : ""}`;
  };
  const shown = w.items.filter((i) => inPlace(i, on) && inShow(i, show));
  const days = Array.from({ length: 7 }, (_, k) => plusDays(week, k));
  const missing = w.total - w.items.length;

  return (
    <main className="mx-auto w-full max-w-[820px] px-5 pb-28 pt-10 sm:pt-16">
      <Refresh on={w.busy} />
      <h1 className="up-display up-rise text-[clamp(2rem,4.6vw,2.8rem)] leading-[1.02]">Your week. {em("Nothing goes out without your yes.")}</h1>
      <div className="mt-6 flex flex-wrap items-center gap-2">
        {week > FIRST_WEEK && <Link href={link({ week: plusDays(week, -7) })} className="up-btn up-btn-ghost px-4 py-2 text-[0.9rem]">← {short(plusDays(week, -7))}</Link>}
        <span className="up-pill up-pill-accent">{short(week)} to {short(plusDays(week, 6))}</span>
        <Link href={link({ week: plusDays(week, 7) })} className="up-btn up-btn-ghost px-4 py-2 text-[0.9rem]">{short(plusDays(week, 7))} →</Link>
      </div>

      <div className="up-card mt-6 p-5 sm:p-6" style={{ borderRadius: 24 }}>
        <p className="up-display text-[1.7rem]">{w.approved} of {w.total} approved</p>
        <div className="up-bar mt-3"><span style={{ width: `${(w.approved / w.total) * 100}%` }} /></div>
        <p className="up-mute mt-3 text-[0.92rem]">{w.posting ? "Approved X and LinkedIn posts go out at their times." : "Posting is off, so approved posts wait. Turn it on in Settings."} Instagram and Articles are posted by hand.</p>
        {w.message && <p className="mt-3 text-[0.95rem]" role="status">{w.message}{w.writing ? "..." : ""}</p>}
        {missing > 0 && <div className="mt-5"><WriteButton week={week} busy={w.writing} label={w.items.length ? `Write the missing ${missing}` : "Write the week"}
          cost={week === FIRST_WEEK ? "Free: this week uses your finished posts and scripts." : "Costs about 50 cents to $1, and stops at $2."} /></div>}
        {!!w.items.length && <div className="mt-5 flex flex-wrap items-center gap-2 text-[0.9rem]">
          <Link href={`/giveaways?week=${week}`} className="up-btn up-btn-ghost px-4 py-2 text-[0.9rem]">Files</Link>
          {Number(w.row?.cost_usd ?? 0) > 0 && <span className="up-mute">Writing cost ${Number(w.row!.cost_usd).toFixed(2)}</span>}
        </div>}
      </div>

      {!!w.items.length && <nav aria-label="Filter posts" className="up-card mt-6 flex flex-wrap items-center gap-x-6 gap-y-3 p-3" style={{ borderRadius: 24 }}>
        {([["on", PLACES], ["show", SHOWS]] as const).map(([key, all]) => <div key={key} className="flex flex-wrap gap-1.5">
          {all.map(([k, label]) => {
            const active = k === (key === "on" ? on : show);
            const n = w.items.filter((i) => key === "on" ? inPlace(i, k) && inShow(i, show) : inPlace(i, on) && inShow(i, k)).length;
            return <Link key={k} href={link({ [key]: k })} scroll={false} aria-current={active ? "true" : undefined}
              className={`up-btn ${active ? "up-btn-light" : "up-btn-ghost"} px-3.5 py-1.5 text-[0.88rem]`}>{label} <span className="opacity-60">{n}</span></Link>;
          })}
        </div>)}
      </nav>}

      {days.map((d) => {
        const items = shown.filter((i) => i.day === d);
        if (!items.length) return null;
        return (
          <section key={d} className="mt-12">
            <h2 className="up-display text-[1.5rem]">{dayName(d)}</h2>
            <div className="mt-4 space-y-4">{items.map((i) => { const r = review(i, w.files), f = w.files.find((x) => x.item_id === i.id) ?? null; return <Card key={i.id} i={i} file={f} fileMaking={!!f && making(f)} {...r} past={isPast(i.slot_at)} />; })}</div>
          </section>
        );
      })}
      {!!w.items.length && !shown.length && <p className="mt-10">{show === "left" ? "Nothing here needs your yes." : show === "approved" ? "Nothing approved here yet." : "Nothing here this week."}</p>}
    </main>
  );
}

export default function Week({ searchParams }: { searchParams: Promise<Query> }) {
  return <><Nav active="week" /><Suspense fallback={<p className="up-mute mx-auto max-w-[820px] px-5 pt-16">Loading…</p>}><Body searchParams={searchParams} /></Suspense></>;
}
