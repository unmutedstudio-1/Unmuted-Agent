import { Suspense } from "react";
import Link from "next/link";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/supabase";
import { currentWeek, goodWeek, loadWeek, making, type Giveaway } from "@/lib/loop";
import { em } from "@/components/ui";
import { Nav } from "@/components/Nav";
import { Copy, Refresh } from "../week/Live";
import FileButtons from "./FileCard";

// The files the tutorials promise: what's in each one, and who asked for it.

const STATE = { making: "Being made", held: "Couldn't finish it", ready: "Needs your yes", approved: "✓ Approved" };
const Pre = ({ children }: { children: string }) => <pre className="mt-2 whitespace-pre-wrap break-words rounded-[14px] p-4 font-sans text-[0.92rem] leading-relaxed" style={{ background: "var(--ghost)" }}>{children}</pre>;

function File({ g, people }: { g: Giveaway; people: { name: string; email: string }[] }) {
  const p = g.page;
  return (
    <article id={g.id} className="up-card scroll-mt-24 p-5 sm:p-7" style={{ borderRadius: 26 }}>
      <div className="flex flex-wrap items-center gap-2 text-[0.84rem]"><span className="up-pill">comment &quot;{g.word}&quot;</span><span className={`up-pill ${g.status === "held" ? "up-pill-you" : "up-pill-accent"}`}>{STATE[g.status]}</span>
        <span className="up-mute ml-auto">${Number(g.cost_usd).toFixed(2)} so far</span></div>
      {p?.open?.h1 && <h2 className="up-display mt-4 text-[1.7rem]">{p.open.h1} {em(p.open.em)}</h2>}
      <p className="up-mute mt-1 line-clamp-2">{g.promise}</p>
      {g.status === "held" && g.reason && <div className="mt-4 rounded-[16px] p-4" style={{ background: "var(--you-bg)" }}><p className="font-medium" style={{ color: "var(--you-fg)" }}>What went wrong</p><p className="mt-1 text-[0.92rem]">{g.reason}</p></div>}
      {p && <>
        {!!p.fields?.length && <p className="mt-5 text-[0.95rem]">They fill in: {p.fields.map((f: any) => `${f.lead} [${f.placeholder}]`).join(" ")}</p>}
        {p.steps?.map((s: any, k: number) => <div key={k} className="mt-5"><p className="font-medium">{k + 1}. {s.title}{s.new_chat ? " (new chat)" : ""}</p><p className="up-mute text-[0.92rem]">{s.how}</p><Pre>{s.text}</Pre></div>)}
        {p.after && <p className="mt-5 text-[0.95rem]">{p.after}</p>}
        {p.skill && <details className="mt-5"><summary className="cursor-pointer font-medium">The Claude Code file: {p.skill.path}</summary><Pre>{p.skill.text}</Pre></details>}
        {p.misses && <p className="mt-5 text-[0.95rem]"><span className="up-mute">What it misses:</span> {p.misses}</p>}
      </>}
      <p className="mt-5 text-[0.95rem]"><span className="up-mute">Page:</span> unmutedstudio.com/free/{g.slug}{g.status !== "approved" && <span className="up-mute"> (hidden until you approve)</span>}</p>
      {!!people.length && <details className="mt-3"><summary className="cursor-pointer font-medium">{people.length} {people.length === 1 ? "person" : "people"} got it</summary><ul className="mt-2 text-[0.92rem]">{people.map((x) => <li key={x.email}>{x.name} · {x.email}</li>)}</ul><div className="mt-2"><Copy label="Copy the emails" text={people.map((x) => x.email).join("\n")} /></div></details>}
      <FileButtons g={g} making={making(g)} />
    </article>
  );
}

/** Everyone who got any file, once each, newest first. Read in blocks because one read stops at 1,000 rows. */
async function everyone() {
  const all = new Map<string, { name: string; email: string; words: string[] }>();
  for (let at = 0; ; at += 1000) {
    const { data, error } = await db().from("loop_contacts").select("slug,name,email").order("last_at", { ascending: false }).order("id").range(at, at + 999);
    if (error) throw new Error(error.message);
    for (const c of data ?? []) { const x = all.get(c.email); if (!x) all.set(c.email, { name: c.name, email: c.email, words: [c.slug] }); else if (!x.words.includes(c.slug)) x.words.push(c.slug); }
    if ((data?.length ?? 0) < 1000) return [...all.values()];
  }
}

function Everyone({ list }: { list: { name: string; email: string; words: string[] }[] }) {
  return (
    <section className="up-card mt-6 p-5 sm:p-6" style={{ borderRadius: 24 }}>
      <div className="flex flex-wrap items-center justify-between gap-3"><p className="up-display text-[1.4rem]">{list.length} {list.length === 1 ? "email" : "emails"} so far</p>
        {!!list.length && <Copy label="Copy all emails" text={list.map((x) => x.email).join("\n")} />}</div>
      <p className="up-mute mt-2 text-[0.92rem]">Everyone who got any file, once each. Nothing emails them.</p>
      {!!list.length && <details className="mt-3"><summary className="cursor-pointer font-medium">See everyone</summary>
        <ul className="mt-3 space-y-1.5 text-[0.92rem]">{list.map((x) => <li key={x.email} className="break-words">{x.name} · {x.email} <span className="up-mute">· {x.words.join(", ")}</span></li>)}</ul></details>}
    </section>
  );
}

async function Body({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const q = await searchParams;
  await requireOwner();
  const week = goodWeek(q.week) ?? currentWeek();
  const w = await loadWeek(week);
  const list = await everyone();
  const slugs = w.files.map((f) => f.slug);
  const { data: people } = slugs.length ? await db().from("loop_contacts").select("slug,name,email").in("slug", slugs).order("first_at", { ascending: false }) : { data: [] };
  return (
    <main className="mx-auto w-full max-w-[820px] px-5 pb-28 pt-10 sm:pt-16">
      <Refresh on={w.files.some(making)} />
      <h1 className="up-display up-rise text-[clamp(2rem,4.6vw,2.8rem)] leading-[1.02]">Giveaways. {em("Nobody gets one without your yes.")}</h1>
      <p className="up-mute mt-3">Week of {week}. <Link href={`/week?week=${week}`} className="underline underline-offset-4">Back to the week</Link></p>
      <Everyone list={list} />
      {!w.files.length && <p className="mt-8">No files yet. Open a tutorial on This week and press &quot;Make the file&quot;.</p>}
      <div className="mt-8 space-y-6">{w.files.map((g) => <File key={g.id} g={g} people={(people ?? []).filter((x) => x.slug === g.slug)} />)}</div>
    </main>
  );
}
export default function Giveaways({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  return <><Nav active="giveaways" /><Suspense fallback={<p className="up-mute mx-auto max-w-[820px] px-5 pt-16">Loading…</p>}><Body searchParams={searchParams} /></Suspense></>;
}
