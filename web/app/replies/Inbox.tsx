"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { markAnswered } from "../desk/actions";
import type { InboxRow } from "@/lib/founders";

const CHANNEL: Record<string, string> = { email: "Email", linkedin: "LinkedIn", x: "X", plan_page: "Plan page" };

function when(iso: string) {
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

function Row({ r }: { r: InboxRow }) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <article className="up-card p-5 sm:p-6" style={{ borderRadius: 24 }}>
      <div className="flex flex-wrap items-center gap-2">
        {r.slug ? <Link href={`/founder/${r.slug}`} className="font-medium hover:underline">{r.name}</Link> : <span className="font-medium">{r.name}</span>}
        {r.company && <span className="up-mute">· {r.company}</span>}
        <span className="up-mute text-[0.86rem]">· {CHANNEL[r.channel] ?? r.channel} · {when(r.at)}</span>
        <span className="ml-auto flex gap-1.5">
          {r.label && <span className="up-pill up-pill-accent">{r.label}</span>}
          {r.handled && <span className="up-pill">Handled</span>}
          {r.test && <span className="up-pill up-pill-you">Test</span>}
        </span>
      </div>
      {r.text ? <p className="mt-3 whitespace-pre-line text-[0.96rem] leading-relaxed">{r.text}</p>
        : <p className="up-mute mt-3 text-[0.92rem]">They replied on {CHANNEL[r.channel] ?? r.channel}. Paste their message on the Today page so the agent can suggest an answer.</p>}
      {r.answer ? (
        <div className="mt-4 rounded-[16px] p-4" style={{ background: "var(--ghost)", boxShadow: "inset 0 0 0 1px var(--ghost-line)" }}>
          <p className="up-mute text-[0.8rem]">Suggested answer</p>
          <p className="mt-1 whitespace-pre-line text-[0.94rem]">{r.answer}</p>
        </div>
      ) : r.text && !r.handled && <p className="up-mute mt-3 text-[0.86rem]">Suggested answer coming within the hour.</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        {r.answer && <button className="up-btn up-btn-light px-4 py-2 text-[0.9rem]"
          onClick={async () => { await navigator.clipboard.writeText(r.answer!); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
          {copied ? "Copied ✓" : "Copy answer"}</button>}
        {r.threadUrl && <a href={r.threadUrl} target="_blank" rel="noopener" className="up-btn up-btn-ghost px-4 py-2 text-[0.9rem]">Open the thread ↗</a>}
        {r.slug && <Link href={`/founder/${r.slug}`} className="up-btn up-btn-ghost px-4 py-2 text-[0.9rem]">Founder page</Link>}
        {!r.handled && <button disabled={busy} className="up-btn up-btn-ghost px-4 py-2 text-[0.9rem]"
          onClick={async () => { setBusy(true); await markAnswered(r.id); router.refresh(); }}>{busy ? "Saving…" : "Mark handled"}</button>}
      </div>
    </article>
  );
}

export default function Inbox({ rows }: { rows: InboxRow[] }) {
  return <div className="mt-6 space-y-3">{rows.map((r) => <Row key={r.id} r={r} />)}</div>;
}
