"use client";
import { useState } from "react";
import type { ReplyCard } from "@/lib/types";
import { markAnswered, saveReplyText, setStatus } from "./actions";
import { em } from "@/components/ui";

// Section 9 takeover cards: replies come before new sends (7.8). The agent has stopped every touch
// for these founders; Abhinav answers them himself.

const CHANNEL: Record<ReplyCard["channel"], string> = { email: "email", linkedin: "LinkedIn", x: "X", plan_page: "the plan page" };
const STATUS: Record<string, string> = { replied: "Replied", interested: "Interested", not_now: "Not now" };

function ago(iso: string) {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

function initials(name: string) {
  return name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
}

export function PasteReply({ replyId, firstName, onSaved, autoFocus }: { replyId: string; firstName: string; onSaved: () => void; autoFocus?: boolean }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="mt-4">
      <textarea value={text} onChange={(e) => setText(e.target.value)} autoFocus={autoFocus} rows={4}
        placeholder={`Paste what ${firstName} said, and the agent writes a suggested answer (within 2 minutes).`}
        className="w-full rounded-[16px] px-4 py-3 text-[0.95rem] outline-none"
        style={{ background: "var(--ghost)", boxShadow: "inset 0 0 0 1px var(--ghost-line)", color: "var(--fg)" }} />
      <div className="mt-2 flex items-center gap-3">
        <button disabled={busy || !text.trim()} className="up-btn up-btn-light px-5 py-2.5 text-[0.92rem]"
          onClick={async () => {
            setBusy(true); setErr(null);
            const r = await saveReplyText(replyId, text).catch(() => ({ ok: false as const, error: "That didn't save." }));
            setBusy(false);
            if (!r.ok) setErr(r.error); else { setText(""); onSaved(); }
          }}>Save their reply</button>
        {err && <span className="text-[0.9rem]" style={{ color: "var(--you-fg)" }}>{err}</span>}
      </div>
    </div>
  );
}

function TakeoverCard({ r, onChange }: { r: ReplyCard; onChange: () => void }) {
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [bad, setBad] = useState(!r.photo);

  const act = async (fn: () => Promise<{ ok: boolean; error?: string } & Record<string, any>>, done: (x: any) => string) => {
    setBusy(true); setNote(null);
    const x = await fn().catch(() => ({ ok: false, error: "That didn't save." }));
    setBusy(false);
    if (!x.ok) { setNote(x.error ?? "That didn't save."); return; }
    setNote(done(x)); onChange();
  };

  return (
    <article className="up-card up-rise mt-4 p-6 sm:p-8">
      <div className="flex flex-wrap items-center gap-4">
        {bad ? (
          <div className="up-display grid h-12 w-12 flex-none place-items-center rounded-full text-[1rem]"
            style={{ background: "var(--accent-soft)", color: "var(--accent)", boxShadow: "inset 0 0 0 1px var(--accent-line)" }}>{initials(r.name)}</div>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={r.photo!} alt="" onError={() => setBad(true)} className="h-12 w-12 flex-none rounded-full object-cover" />
        )}
        <div className="min-w-[200px] flex-1">
          <p className="font-medium">{r.name} <span className="up-mute">· {r.company}{r.batch ? ` · YC ${r.batch}` : ""}</span></p>
          <p className="up-mute text-[0.88rem]">Replied on {CHANNEL[r.channel]} · {ago(r.receivedAt)} · plan page {r.pageViews ? `opened ${r.pageViews}×` : "not opened yet"}</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {r.test && <span className="up-pill up-pill-you">Test</span>}
          <span className={`up-pill ${r.status === "interested" ? "up-pill-accent" : ""}`}>{STATUS[r.status] ?? r.status}{r.status === "not_now" && r.recheck ? ` · recheck ${r.recheck}` : ""}</span>
        </div>
      </div>

      {r.text ? (
        <blockquote className="mt-5 whitespace-pre-wrap border-l-2 pl-4 text-[0.98rem] leading-relaxed" style={{ borderColor: "var(--accent)" }}>
          {r.text.length > 900 ? `${r.text.slice(0, 900)}…` : r.text}
        </blockquote>
      ) : !r.pending ? (
        <PasteReply replyId={r.replyId} firstName={r.firstName} onSaved={onChange} />
      ) : null}

      {r.text && (r.pending ? (
        <p className="up-mute mt-5 text-[0.92rem]">Writing a suggested answer. It shows here within 2 minutes.</p>
      ) : r.answer ? (
        <div className="mt-5">
          <p className="up-mute text-[0.85rem]">Looks like: {r.label ?? "something else"} · suggested answer</p>
          <div className="mt-2 whitespace-pre-wrap rounded-[18px] px-5 py-4 text-[0.95rem] leading-relaxed"
            style={{ background: "var(--ghost)", boxShadow: "inset 0 0 0 1px var(--ghost-line)" }}>{r.answer}</div>
        </div>
      ) : null)}

      <div className="mt-6 flex flex-wrap items-center gap-2">
        {r.answer && (
          <button className="up-btn up-btn-light px-5 py-2.5 text-[0.92rem]" onClick={() => {
            navigator.clipboard.writeText(r.answer!).then(() => setCopied(true)).catch(() => setCopied(false));
            if (r.threadUrl) window.open(r.threadUrl, "_blank", "noopener");
          }}>{r.threadUrl ? "Copy answer, open thread" : "Copy answer"}</button>
        )}
        {!r.answer && r.threadUrl && (
          <a href={r.threadUrl} target="_blank" rel="noopener" className="up-btn up-btn-ghost px-4 py-2.5 text-[0.92rem]">Open thread</a>
        )}
        {copied && <span className="up-pill up-pill-accent">✓ Copied</span>}
      </div>

      <div className="mt-5 flex flex-wrap gap-2 pt-5 text-[0.9rem]" style={{ boxShadow: "inset 0 1px 0 var(--line)" }}>
        <button disabled={busy} className="up-btn up-btn-ghost px-3.5 py-2" onClick={() => act(() => setStatus(r.founderId, "interested"), () => `${r.firstName}: Interested`)}>Interested</button>
        <button disabled={busy} className="up-btn up-btn-ghost px-3.5 py-2" onClick={() => act(() => setStatus(r.founderId, "not_now"), (x) => `${r.firstName}: Not now, recheck ${x.recheck}`)}>Not now</button>
        <button disabled={busy} className="up-btn up-btn-ghost px-3.5 py-2" onClick={() => act(() => setStatus(r.founderId, "lost"), () => `${r.firstName}: Lost`)}>Lost</button>
        <button disabled={busy} className="up-btn up-btn-ghost px-3.5 py-2" onClick={() => act(() => markAnswered(r.replyId), () => "Marked answered")}>I answered ✓</button>
        <button disabled={busy} className="up-btn up-btn-ghost px-3.5 py-2" title="The agent may write to them again"
          onClick={() => { if (confirm(`Set ${r.firstName} back to active? The agent will start writing to them again.`)) act(() => setStatus(r.founderId, "active"), (x) => `${r.firstName} is active again (${x.restored} touches back)`); }}>Back to active</button>
      </div>
      {note && <p className="up-pill mt-4">{note}</p>}
    </article>
  );
}

export default function ReplyNow({ replies, onChange }: { replies: ReplyCard[]; onChange: () => void }) {
  if (!replies.length) return null;
  return (
    <section className="mt-10">
      <h2 className="up-display text-[1.6rem] leading-[1.1]">Reply now. {em(`${replies.length} waiting.`)}</h2>
      <p className="up-mute mt-1 text-[0.92rem]">Every touch for these founders is stopped. They&apos;re yours: answer them yourself, then mark where they stand.</p>
      {replies.map((r) => <TakeoverCard key={r.replyId} r={r} onChange={onChange} />)}
    </section>
  );
}
