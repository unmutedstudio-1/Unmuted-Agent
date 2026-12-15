"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { RecheckItem } from "@/lib/today";
import { recheckAgain, recheckLost, recheckSent } from "./recheck-actions";

const CHANNEL: Record<string, string> = { email: "email", linkedin: "LinkedIn", x: "X", plan_page: "the plan page" };

function Card({ r }: { r: RecheckItem }) {
  const router = useRouter();
  const [text, setText] = useState(r.draft ?? "");
  const [note, setNote] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const act = (fn: () => Promise<unknown>, done: string) => start(async () => { await fn(); setNote(done); router.refresh(); });

  async function copyOpen() {
    try { await navigator.clipboard.writeText(text); setNote("Copied. Paste it, then press Sent."); } catch { setNote("Couldn't copy: select the text and copy it."); }
    window.open(r.openUrl, "_blank", "noopener");
  }

  return (
    <li className="up-card p-5" style={{ borderRadius: 22 }}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-medium">
          <Link href={`/founder/${r.slug}`} className="underline-offset-4 hover:underline">{r.name}</Link>
          <span className="up-mute"> · {r.company}</span>
          {r.test && <span className="up-pill up-pill-you ml-2">Test</span>}
        </p>
        <p className="up-mute text-[0.82rem]">said not now {r.saidOn ? `on ${r.saidOn}` : ""}{r.channel ? ` on ${CHANNEL[r.channel] ?? r.channel}` : ""}</p>
      </div>
      {r.theirWords && <p className="up-mute mt-2 text-[0.9rem] italic">&ldquo;{r.theirWords}&rdquo;</p>}
      <p className="up-mute mt-1 text-[0.82rem]">{r.planOpens ? `Opened their plan page ${r.planOpens} time${r.planOpens === 1 ? "" : "s"}.` : "Hasn't opened their plan page."}</p>
      {r.draft === null ? (
        <p className="up-mute mt-4 text-[0.9rem]">The check-back is drafted at 9:30 AM with the morning ping.</p>
      ) : (
        <textarea aria-label={`Check-back for ${r.name}`} className="up-input mt-4 text-[0.93rem] leading-relaxed" rows={Math.min(8, Math.max(4, text.split("\n").length + 1))}
          value={text} onChange={(e) => setText(e.target.value)} />
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className="up-btn up-btn-light px-4 py-2 text-[0.9rem]" disabled={pending || r.draft === null} onClick={copyOpen}>
          Copy and open {CHANNEL[r.channel ?? ""] ?? "the thread"}
        </button>
        <button type="button" className="up-btn up-btn-ghost px-4 py-2 text-[0.9rem]" disabled={pending} onClick={() => act(() => recheckSent(r.id), "Marked as sent.")}>Sent</button>
        <button type="button" className="up-btn up-btn-ghost px-4 py-2 text-[0.9rem]" disabled={pending} onClick={() => act(() => recheckAgain(r.id), "Rechecking later.")}>Not now again</button>
        <button type="button" className="up-btn up-btn-ghost px-4 py-2 text-[0.9rem]" disabled={pending} onClick={() => act(() => recheckLost(r.id), "Marked lost.")}>Lost</button>
      </div>
      {note && <p className="up-mute mt-2 text-[0.82rem]" role="status">{note}</p>}
    </li>
  );
}

/** Recheck today (8.8): founders who said "not now" and whose recheck date has come. */
export default function Rechecks({ items }: { items: RecheckItem[] }) {
  if (!items.length) return null;
  return (
    <section className="mt-12">
      <p className="text-[0.78rem] font-medium uppercase tracking-[0.14em] up-mute">Recheck today</p>
      <ul className="mt-3 space-y-3">{items.map((r) => <Card key={r.id} r={r} />)}</ul>
    </section>
  );
}
