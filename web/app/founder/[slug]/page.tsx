import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireOwner } from "@/lib/auth";
import { loadFounder } from "@/lib/founders";
import { stageOf, batchLabel, CHANNEL_LABEL, planUrl, dateTime, shortDate } from "@/lib/stages";
import { SIGNAL_LABEL } from "@/lib/types";
import { em } from "@/components/ui";
import { Nav } from "@/components/Nav";

// One founder: who they are, what we found, what we wrote, what we sent, and how they responded.

const KIND: Record<string, string> = {
  li_request: "LinkedIn request", li_message: "LinkedIn message", x_follow: "X follow", x_dm: "X DM",
  email_1: "Email 1", email_2: "Email 2", email_3: "Email 3",
};
const STATUS_PILL: Record<string, string> = { sent: "up-pill-accent", scheduled: "", skipped: "up-pill-you", cancelled: "up-pill-you" };

function Section({ title, children, n }: { title: string; children: React.ReactNode; n?: number }) {
  return (
    <section className="mt-12">
      <p className="flex items-center gap-3 text-[0.8rem] font-medium up-mute">
        <span className="h-px w-8" style={{ background: "var(--line-strong)" }} />{title}{n !== undefined ? ` (${n})` : ""}
      </p>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Src({ url }: { url?: string | null }) {
  if (!url) return null;
  let host = url;
  try { host = new URL(url).hostname.replace(/^www\./, ""); } catch {}
  return <a href={url} target="_blank" rel="noopener" className="up-accent text-[0.82rem] underline-offset-2 hover:underline">{host} ↗</a>;
}

async function Body({ params }: { params: Promise<{ slug: string }> }) {
  await requireOwner();
  const { slug } = await params;
  const d = await loadFounder(slug);
  if (!d) notFound();
  const { f, touches, signals, replies, visits } = d;
  const r = f.research ?? {}, a = f.assets ?? {}, checks = f.checks ?? {};
  const s = stageOf(f.status);
  const name = [f.first_name, f.last_name].filter(Boolean).join(" ") || f.company;
  const factUrl = new Map<string, string>([...((f.facts ?? r.facts ?? []) as any[]), ...((r.voice_samples ?? []) as any[])].map((x: any) => [x.id, x.source_url ?? x.url]));
  const audience = Array.isArray(a.audience) ? a.audience : (() => { try { return JSON.parse(a.audience ?? "[]"); } catch { return []; } })();
  const totalSeconds = visits.reduce((n, v) => n + (v.seconds ?? 0), 0);
  const deepest = visits.reduce((n, v) => Math.max(n, v.scroll ?? 0), 0);

  return (
    <main className="mx-auto w-full max-w-[860px] px-5 pb-28 pt-10 sm:pt-16">
      <Link href="/contacted" className="up-mute text-[0.88rem]">← Contacted</Link>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className="up-pill">{batchLabel(f.founder_group)}{f.yc_batch ? ` · YC ${f.yc_batch}` : ""}</span>
        <span className={`up-pill ${s.stage === "lost" ? "up-pill-you" : s.stage === "in_sequence" ? "" : "up-pill-accent"}`}>{s.label}{s.note ? ` · ${s.note}` : ""}</span>
        {f.status === "held" && <Link href="/review" className="up-pill up-pill-you">Held: open in Review</Link>}
      </div>
      <h1 className="up-display up-rise mt-3 text-[clamp(2rem,4.6vw,2.8rem)] leading-[1.02]">{name}. {em(f.company)}</h1>
      {f.company_one_liner && <p className="up-mute mt-2">{f.company_one_liner}</p>}
      <div className="mt-5 flex flex-wrap gap-2 text-[0.88rem]">
        {f.linkedin_url && <a href={f.linkedin_url} target="_blank" rel="noopener" className="up-btn up-btn-ghost px-3.5 py-1.5">LinkedIn ↗</a>}
        {f.x_handle && <a href={`https://x.com/${f.x_handle}`} target="_blank" rel="noopener" className="up-btn up-btn-ghost px-3.5 py-1.5">X @{f.x_handle} ↗</a>}
        {f.website && <a href={f.website} target="_blank" rel="noopener" className="up-btn up-btn-ghost px-3.5 py-1.5">Website ↗</a>}
        {f.slug && <a href={planUrl(f.slug)!} target="_blank" rel="noopener" className="up-btn up-btn-light px-3.5 py-1.5">Their plan page ↗</a>}
      </div>
      <p className="up-mute mt-3 text-[0.86rem]">
        Email: {f.email ? <>{f.email} <span className="up-pill ml-1">{f.email_status ?? "not checked"}</span></> : "none found"}
        {f.cost_usd ? <> · research cost ${Number(f.cost_usd).toFixed(2)}</> : null}
        {f.researched_at ? <> · researched {shortDate(f.researched_at)}</> : null}
      </p>

      {/* Hook and plan */}
      <Section title="Hook">
        {f.hook ? <p className="up-display text-[1.35rem] leading-snug">“{f.hook}” <Src url={f.hook_source_url} /></p> : <p className="up-mute">No hook written.</p>}
      </Section>

      {Array.isArray(a.topics) && a.topics.length > 0 && (
        <Section title="Topics they could be known for">
          <ol className="space-y-4">
            {a.topics.map((t: any, k: number) => (
              <li key={k} className="up-card p-5" style={{ borderRadius: 20 }}>
                <p className="font-medium">{k + 1}. {t.topic}</p>
                {t.their_line && <p className="up-mute mt-2 text-[0.92rem]">Their line: “{t.their_line}” <Src url={factUrl.get(t.from_id)} /></p>}
              </li>
            ))}
          </ol>
        </Section>
      )}

      {audience.length > 0 && (
        <Section title="Who it reaches">
          <ul className="space-y-2 text-[0.94rem]">
            {audience.map((x: any, k: number) => <li key={k}><span className="font-medium">{x.who}</span> <span className="up-mute">on {x.where === "x" ? "X" : "LinkedIn"}: {x.needs}</span></li>)}
          </ul>
        </Section>
      )}

      {Array.isArray(a.video_ideas) && a.video_ideas.length > 0 && (
        <Section title="Video ideas">
          <ol className="space-y-3">
            {a.video_ideas.map((v: any, k: number) => <li key={k}><p className="font-medium">{k + 1}. {v.hook}</p><p className="up-mute text-[0.92rem]">{v.covers}</p></li>)}
          </ol>
        </Section>
      )}

      {Array.isArray(a.posts) && a.posts.length > 0 && (
        <Section title="Posts" n={a.posts.length}>
          <div className="grid gap-3 md:grid-cols-2">
            {a.posts.map((p: any, k: number) => (
              <div key={k} className="up-card whitespace-pre-line p-5 text-[0.92rem] leading-relaxed" style={{ borderRadius: 20 }}>
                <p className="up-mute mb-2 text-[0.78rem]">Post {k + 1}</p>{p.text ?? p}
              </div>
            ))}
          </div>
        </Section>
      )}

      {/* Messages */}
      <Section title="Every message" n={touches.length}>
        {touches.length === 0 ? <p className="up-mute">No messages scheduled yet.</p> : (
          <ul>
            {touches.map((t: any, k: number) => (
              <li key={k} className="up-line py-4">
                <div className="flex flex-wrap items-center gap-2 text-[0.9rem]">
                  <span className="font-medium">Day {t.day} · {KIND[t.kind] ?? t.kind}</span>
                  <span className={`up-pill ${STATUS_PILL[t.status] ?? ""}`}>{t.status}</span>
                  <span className="up-mute">{t.status === "sent" ? `sent ${dateTime(t.sent_at)}${t.sent_by === "abhinav" ? " by you" : ""}` : `due ${shortDate(t.due_date + "T06:00:00Z")}`}</span>
                  {t.skip_reason && <span className="up-mute">· {t.skip_reason}</span>}
                  {t.arm && <span className="up-pill">version {t.arm.toUpperCase()}</span>}
                  {t.is_test && <span className="up-pill up-pill-you">Test</span>}
                </div>
                {t.subject && <p className="mt-2 text-[0.9rem]"><span className="up-mute">Subject:</span> {t.subject}</p>}
                {t.text && <details className="mt-1"><summary className="up-mute cursor-pointer text-[0.86rem]">Show text</summary>
                  <p className="mt-2 whitespace-pre-line rounded-[14px] p-4 text-[0.9rem]" style={{ background: "var(--ghost)" }}>{t.text}</p></details>}
              </li>
            ))}
          </ul>
        )}
      </Section>

      {/* Responses */}
      <Section title="Replies" n={replies.length}>
        {replies.length === 0 ? <p className="up-mute">No replies.</p> : replies.map((x: any) => (
          <div key={x.id} className="up-card mb-3 p-5" style={{ borderRadius: 20 }}>
            <p className="text-[0.86rem]"><span className="font-medium">{CHANNEL_LABEL[x.channel] ?? x.channel}</span>
              <span className="up-mute"> · {dateTime(x.received_at)} · {x.kind === "reply" ? (x.classification ?? "not classified yet") : x.kind}</span>
              {x.handled_by_abhinav && <span className="up-pill ml-2">Handled</span>}</p>
            {x.text && <p className="mt-2 whitespace-pre-line text-[0.94rem]">{x.text}</p>}
            {x.suggested_answer && <p className="up-mute mt-3 whitespace-pre-line text-[0.9rem]"><span className="up-accent">Suggested answer:</span> {x.suggested_answer}</p>}
          </div>
        ))}
      </Section>

      <Section title="Signals" n={signals.length}>
        {signals.length === 0 ? <p className="up-mute">No signals yet.</p> : (
          <ul>{signals.map((x: any, k: number) => (
            <li key={k} className="up-line flex flex-wrap justify-between gap-2 py-3 text-[0.92rem]">
              <span>{SIGNAL_LABEL[x.kind] ?? x.kind} <span className="up-mute">· {x.weight}{x.detail ? ` · ${x.detail}` : ""}</span> {x.is_test && <span className="up-pill up-pill-you ml-1">Test</span>}</span>
              <span className="up-mute">{dateTime(x.seen_at)}</span>
            </li>))}</ul>
        )}
      </Section>

      <Section title="Plan page">
        <p className="text-[0.94rem]">{visits.length} visit{visits.length === 1 ? "" : "s"} · {Math.round(totalSeconds / 60 * 10) / 10} min in total · deepest scroll {deepest}%</p>
        {visits.length > 0 && (
          <ul className="mt-3">{visits.map((v, k) => (
            <li key={k} className="up-line flex flex-wrap justify-between gap-2 py-3 text-[0.9rem]">
              <span>{dateTime(v.at)}{v.clicks.length ? <span className="up-mute"> · {v.clicks.join(", ")}</span> : null}</span>
              <span className="up-mute">{v.seconds !== null ? `${v.seconds}s on page · scrolled ${v.scroll ?? 0}%` : "still open or closed early"}</span>
            </li>))}</ul>
        )}
      </Section>

      {/* Research */}
      <Section title="Research and sources">
        {r.founder?.story && <p className="text-[0.94rem] leading-relaxed">{r.founder.story}</p>}
        {Array.isArray(r.opinions) && r.opinions.length > 0 && <>
          <p className="up-mute mt-5 text-[0.84rem]">Opinions they've shared</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-[0.92rem]">{r.opinions.map((o: any, k: number) => <li key={k}>{o.text ?? o.opinion ?? String(o)} <Src url={o.source_url ?? o.url} /></li>)}</ul>
        </>}
        {Array.isArray(r.voice_samples) && r.voice_samples.length > 0 && <>
          <p className="up-mute mt-5 text-[0.84rem]">In their words</p>
          <ul className="mt-2 space-y-2 text-[0.92rem]">{r.voice_samples.map((q: any, k: number) => <li key={k}>“{q.text ?? q.quote ?? String(q)}” <span className="up-mute text-[0.82rem]">{q.where}{q.date ? `, ${q.date}` : ""}</span> <Src url={q.source_url ?? q.url} /></li>)}</ul>
        </>}
        <details className="mt-5">
          <summary className="up-mute cursor-pointer text-[0.88rem]">All facts with sources ({(f.facts ?? r.facts ?? []).length})</summary>
          <ul className="mt-3 space-y-2 text-[0.9rem]">{((f.facts ?? r.facts ?? []) as any[]).map((x: any, k: number) => (
            <li key={k}><span className="up-mute">{x.id}</span> {x.text ?? x.fact ?? x.claim} <Src url={x.url ?? x.source_url} /></li>))}</ul>
        </details>
        <p className="up-mute mt-5 text-[0.86rem]">Self-check: {checks.passed === true ? "passed" : checks.passed === false ? "held" : "not run"}
          {checks.attempts ? ` after ${checks.attempts} attempt${checks.attempts === 1 ? "" : "s"}` : ""}{f.status_reason ? ` · ${f.status_reason}` : ""}</p>
      </Section>
    </main>
  );
}

export default function FounderPage({ params }: { params: Promise<{ slug: string }> }) {
  return (
    <>
      <Nav active="contacted" />
      <Suspense fallback={<p className="up-mute mx-auto max-w-[860px] px-5 pt-16">Loading…</p>}>
        <Body params={params} />
      </Suspense>
    </>
  );
}
