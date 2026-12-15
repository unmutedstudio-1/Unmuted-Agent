import { Suspense } from "react";
import Link from "next/link";
import { requireOwner } from "@/lib/auth";
import { loadContacted } from "@/lib/founders";
import { CHANNEL_LABEL, planUrl, shortDate, type Stage } from "@/lib/stages";
import { em } from "@/components/ui";
import { Nav } from "@/components/Nav";
import Filters from "./Filters";

// Every founder we've reached, newest first. Clicking a row opens the Founder page.

const STAGE_PILL: Record<Stage, string> = {
  in_sequence: "", replied: "up-pill-accent", interested: "up-pill-accent", call: "up-pill-accent", pilot_paid: "up-pill-accent", lost: "up-pill-you",
};

async function Body({ searchParams }: { searchParams: Promise<{ q?: string; stage?: string }> }) {
  await requireOwner();
  const sp = await searchParams;
  const q = sp.q ?? "", stage = sp.stage ?? "";
  const { rows, total } = await loadContacted(q, stage);
  return (
    <main className="mx-auto w-full max-w-[1000px] px-5 pb-28 pt-10 sm:pt-16">
      <h1 className="up-display up-rise text-[clamp(2rem,4.6vw,2.8rem)] leading-[1.02]">Contacted. {em(`${total} founder${total === 1 ? "" : "s"} reached.`)}</h1>
      <Filters q={q} stage={stage} />

      {rows.length === 0 ? (
        <p className="up-mute mt-10">{total ? "Nobody matches that search." : "Nobody has been contacted yet. Outreach starts Monday January 4."}</p>
      ) : (
        <div className="mt-6">
          <div className="up-mute up-line hidden grid-cols-[1.3fr_1fr_0.8fr_0.9fr_1fr_0.9fr] gap-3 px-3 pb-2 text-[0.78rem] font-medium md:grid">
            <span>Founder</span><span>Company</span><span>Batch</span><span>Stage</span><span>Last touch</span><span className="text-right">Plan page</span>
          </div>
          {rows.map((r) => (
            <div key={r.slug} className="up-line relative grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 rounded-[14px] px-3 py-3.5 transition-colors hover:bg-[var(--ghost)] md:grid-cols-[1.3fr_1fr_0.8fr_0.9fr_1fr_0.9fr]">
              <Link href={`/founder/${r.slug}`} className="font-medium after:absolute after:inset-0">{r.name}</Link>
              <span className="up-mute text-[0.92rem] md:text-[var(--fg)]">{r.company}</span>
              <span className="up-mute text-[0.88rem]">{r.batch}</span>
              <span><span className={`up-pill ${STAGE_PILL[r.stage]}`}>{r.stageLabel}{r.note ? ` · ${r.note}` : ""}</span></span>
              <span className="up-mute text-[0.88rem]">{CHANNEL_LABEL[r.lastChannel] ?? r.lastChannel} · {shortDate(r.lastAt)}</span>
              <span className="relative z-10 flex items-center justify-end gap-2 text-[0.88rem]">
                <span className="up-mute whitespace-nowrap">{r.views} view{r.views === 1 ? "" : "s"}</span>
                <a href={planUrl(r.slug)!} target="_blank" rel="noopener" className="up-btn up-btn-ghost whitespace-nowrap px-2.5 py-1 text-[0.8rem]">Open ↗</a>
              </span>
            </div>
          ))}
        </div>
      )}
    </main>
  );
}

export default function Contacted({ searchParams }: { searchParams: Promise<{ q?: string; stage?: string }> }) {
  return (
    <>
      <Nav active="contacted" />
      <Suspense fallback={<p className="up-mute mx-auto max-w-[1000px] px-5 pt-16">Loading…</p>}>
        <Body searchParams={searchParams} />
      </Suspense>
    </>
  );
}
