import { Suspense } from "react";
import Link from "next/link";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/supabase";
import { currentWeek, goodWeek, loadWeek, making, type Giveaway } from "@/lib/loop";
import { em } from "@/components/ui";
import { Nav } from "@/components/Nav";
import { Copy, Refresh } from "../week/Live";
import FileButtons from "./FileCard";

// The files the tutorials promise: what's in each one, how its test went, and who asked for it.

const STATE = { making: "Being made", held: "Held: not good enough", ready: "Passed its test", approved: "✓ Approved" };
const Pre = ({ children }: { children: string }) => <pre className="mt-2 whitespace-pre-wrap break-words rounded-[14px] p-4 font-sans text-[0.92rem] leading-relaxed" style={{ background: "var(--ghost)" }}>{children}</pre>;

function File({ g, people }: { g: Giveaway; people: { name: string; email: string }[] }) {
  const p = g.page;
  return (
    <article id={g.id} className="up-card scroll-mt-24 p-5 sm:p-7" style={{ borderRadius: 26 }}>
      <div className="flex flex-wrap items-center gap-2 text-[0.84rem]"><span className="up-pill">comment &quot;{g.word}&quot;</span><span className={`up-pill ${g.status === "held" ? "up-pill-you" : "up-pill-accent"}`}>{STATE[g.status]}</span>
        <span className="up-mute ml-auto">${Number(g.cost_usd).toFixed(2)} so far</span></div>
      {p?.open?.h1 && <h2 className="up-display mt-4 text-[1.7rem]">{p.open.h1} {em(p.open.em)}</h2>}
      <p className="up-mute mt-1">{g.promise}</p>
      {g.status === "held" && g.reason && <div className="mt-4 rounded-[16px] p-4" style={{ background: "var(--you-bg)" }}><p className="font-medium" style={{ color: "var(--you-fg)" }}>Why it&apos;s held</p><p className="mt-1 text-[0.92rem]">{g.reason}</p></div>}
      {p && <>
        {!!p.fields?.length && <p className="mt-5 text-[0.95rem]">They fill in: {p.fields.map((f: any) => `${f.lead} [${f.placeholder}]`).join(" ")}</p>}
        {p.steps?.map((s: any, k: number) => <div key={k} className="mt-5"><p className="font-medium">{k + 1}. {s.title}{s.new_chat ? " (new chat)" : ""}</p><p className="up-mute text-[0.92rem]">{s.how}</p><Pre>{s.text}</Pre></div>)}
        {p.after && <p className="mt-5 text-[0.95rem]">{p.after}</p>}
        {p.skill && <details className="mt-5"><summary className="cursor-pointer font-medium">The Claude Code file: {p.skill.path}</summary><Pre>{p.skill.text}</Pre></details>}
        {p.example && <details className="mt-3" open><summary className="cursor-pointer font-medium">Real before and after, from {p.example.source}</summary>{p.example.note && <p className="up-mute mt-2 text-[0.88rem]">{p.example.note}</p>}<div className="grid gap-3 sm:grid-cols-2"><div><p className="up-mute mt-3 text-[0.82rem]">Without it</p><Pre>{p.example.before}</Pre></div><div><p className="up-mute mt-3 text-[0.82rem]">With it</p><Pre>{p.example.after}</Pre></div></div></details>}
        {p.misses && <p className="mt-5 text-[0.95rem]"><span className="up-mute">What it misses:</span> {p.misses}</p>}
      </>}
      {!!g.tests?.length && <details className="mt-5"><summary className="cursor-pointer font-medium">How the tests went ({g.tests.length})</summary>
        <p className="up-mute mt-2 text-[0.86rem]">Claude was sent these exact words. It was given the page&apos;s text instead of opening the link. {p?.skill?.path === "CLAUDE.md" ? "Claude was told it's Claude Code, and its changes to the file were really made. Try it once in the real Claude Code too." : p?.skill ? "The Claude Code file wasn't run, so try that one yourself once." : ""}</p>
        {g.tests.map((t: any) => <div key={t.round} className="mt-4"><p className="font-medium">Test {t.round}: {t.problems.length ? "not good enough" : "passed"} · <a className="underline underline-offset-4" href={t.source} target="_blank" rel="noopener">the page it used</a></p>
          {t.problems.map((x: string) => <p key={x} className="mt-1 text-[0.92rem]">{x}</p>)}
          {t.turns.map((x: any, k: number) => <details key={k} className="mt-2"><summary className="up-mute cursor-pointer text-[0.9rem]">Message {k + 1} and its answer</summary><Pre>{x.sent}</Pre><Pre>{x.got}</Pre></details>)}</div>)}
      </details>}
      <p className="mt-5 text-[0.95rem]"><span className="up-mute">Page:</span> unmutedstudio.com/free/{g.slug}{g.status !== "approved" && <span className="up-mute"> (hidden until you approve)</span>}</p>
      {!!people.length && <details className="mt-3"><summary className="cursor-pointer font-medium">{people.length} {people.length === 1 ? "person" : "people"} got it</summary><ul className="mt-2 text-[0.92rem]">{people.map((x) => <li key={x.email}>{x.name} · {x.email}</li>)}</ul><div className="mt-2"><Copy label="Copy the emails" text={people.map((x) => x.email).join("\n")} /></div></details>}
      <FileButtons g={g} making={making(g)} />
    </article>
  );
}

async function Body({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const q = await searchParams;
  await requireOwner();
  const week = goodWeek(q.week) ?? currentWeek();
  const w = await loadWeek(week);
  const slugs = w.files.map((f) => f.slug);
  const { data: people } = slugs.length ? await db().from("loop_contacts").select("slug,name,email").in("slug", slugs).order("first_at", { ascending: false }) : { data: [] };
  return (
    <main className="mx-auto w-full max-w-[820px] px-5 pb-28 pt-10 sm:pt-16">
      <Refresh on={w.files.some(making)} />
      <h1 className="up-display up-rise text-[clamp(2rem,4.6vw,2.8rem)] leading-[1.02]">Giveaways. {em("Tested before anyone gets them.")}</h1>
      <p className="up-mute mt-3">Week of {week}. <Link href={`/week?week=${week}`} className="underline underline-offset-4">Back to the week</Link></p>
      {!w.files.length && <p className="mt-8">No files yet. Open a tutorial on This week and press &quot;Make and test the file&quot;.</p>}
      <div className="mt-8 space-y-6">{w.files.map((g) => <File key={g.id} g={g} people={(people ?? []).filter((x) => x.slug === g.slug)} />)}</div>
    </main>
  );
}
export default function Giveaways({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  return <><Nav active="giveaways" /><Suspense fallback={<p className="up-mute mx-auto max-w-[820px] px-5 pt-16">Loading…</p>}><Body searchParams={searchParams} /></Suspense></>;
}
