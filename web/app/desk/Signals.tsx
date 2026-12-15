"use client";
// Section 10.1 on the Send Desk: the warm inbound list (people who engaged but aren't founders we
// track, each with a drafted DM) and the "Add signal" box. Nothing here sends anything.
import { useState } from "react";
import { SIGNAL_CHOICES, type WarmPerson } from "@/lib/types";
import { em } from "@/components/ui";
import { addSignal, warmDismiss, warmDone } from "./actions";

function ago(iso: string) {
  const h = Math.round((Date.now() - Date.parse(iso)) / 3600000);
  return h < 1 ? "just now" : h < 24 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}

function Person({ p, locked, onChange }: { p: WarmPerson; locked: boolean; onChange: () => void }) {
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const act = async (fn: () => Promise<{ ok: boolean; error?: string }>) => {
    setBusy(true); setNote(null);
    const r = await fn().catch(() => ({ ok: false, error: "That didn't save." }));
    setBusy(false);
    if (!r.ok) setNote(r.error ?? "That didn't save."); else onChange();
  };
  const where = p.platform === "x" ? "X" : "LinkedIn";
  return (
    <article className="up-card up-rise mt-3 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">{p.name ?? (p.platform === "x" ? `@${p.handle}` : p.handle.replace(/^linkedin\.com\/in\//, ""))}
          <span className="up-mute"> · {p.what} · {ago(p.seenAt)}</span></p>
        <div className="flex gap-1.5">
          {p.test && <span className="up-pill up-pill-you">Test</span>}
          <span className="up-pill">{where}</span>
        </div>
      </div>
      {p.draft ? (
        <div className="mt-4 whitespace-pre-wrap rounded-[18px] px-5 py-4 text-[0.95rem] leading-relaxed"
          style={{ background: "var(--ghost)", boxShadow: "inset 0 0 0 1px var(--ghost-line)" }}>{p.draft}</div>
      ) : (
        <p className="up-mute mt-3 text-[0.9rem]">A short DM for them is drafted within the hour.</p>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-2 text-[0.9rem]">
        <button disabled={locked} className="up-btn up-btn-light px-4 py-2" onClick={() => {
          if (p.draft) navigator.clipboard.writeText(p.draft).then(() => setCopied(true)).catch(() => setCopied(false));
          window.open(p.url, "_blank", "noopener");
        }}>{p.draft ? `Copy DM, open ${where}` : `Open ${where}`}</button>
        <button disabled={busy || locked} className="up-btn up-btn-ghost px-3.5 py-2" onClick={() => act(() => warmDone(p.id))}>Sent ✓</button>
        <button disabled={busy} className="up-btn up-btn-ghost px-3.5 py-2" onClick={() => act(() => warmDismiss(p.id))}>Not worth it</button>
        {copied && <span className="up-pill up-pill-accent">✓ Copied</span>}
      </div>
      {note && <p className="up-pill mt-3">{note}</p>}
    </article>
  );
}

export function WarmInbound({ people, locked, onChange }: { people: WarmPerson[]; locked: boolean; onChange: () => void }) {
  if (!people.length) return null;
  return (
    <section className="mt-10">
      <h2 className="up-display text-[1.6rem] leading-[1.1]">Warm inbound. {em(`${people.length} new.`)}</h2>
      <p className="up-mute mt-1 text-[0.92rem]">They engaged with you but aren&apos;t founders we track. Send the DM yourself if it fits.</p>
      {people.map((p) => <Person key={p.id} p={p} locked={locked} onChange={onChange} />)}
    </section>
  );
}

export function AddSignal({ onAdded }: { onAdded: () => void }) {
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState("");
  const [kind, setKind] = useState<string>(SIGNAL_CHOICES[0].kind);
  const [yc, setYc] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  if (!open) {
    return (
      <button className="up-btn up-btn-ghost mt-10 px-4 py-2 text-[0.9rem]" onClick={() => setOpen(true)}>
        + Add a signal <span className="up-mute">(someone viewed your profile, followed or commented)</span>
      </button>
    );
  }
  return (
    <form className="up-card mt-10 p-5 sm:p-6" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true); setNote(null);
      const r = await addSignal(link, kind, yc || null).catch(() => ({ ok: false as const, error: "That didn't save." }));
      setBusy(false);
      if (!r.ok) { setNote({ ok: false, text: r.error }); return; }
      setNote({ ok: true, text: r.message }); setLink(""); setYc(""); onAdded();
    }}>
      <p className="font-medium">Add a signal</p>
      <p className="up-mute mt-1 text-[0.88rem]">Paste their LinkedIn or X profile. Founders we track jump the queue; anyone else goes to Warm inbound.</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto]">
        <input className="up-input" required value={link} onChange={(e) => setLink(e.target.value)}
          placeholder="linkedin.com/in/… or x.com/… or @handle" aria-label="Their profile link" />
        <select className="up-input" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="What they did">
          {SIGNAL_CHOICES.map((c) => <option key={c.kind} value={c.kind}>{c.label}</option>)}
        </select>
      </div>
      <input className="up-input mt-3 w-full" value={yc} onChange={(e) => setYc(e.target.value)}
        placeholder="YC company link, if they're a YC founder we don't track yet (optional)" aria-label="YC company link" />
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button disabled={busy} className="up-btn up-btn-light px-5 py-2.5 text-[0.92rem]">{busy ? "Saving…" : "Add signal"}</button>
        <button type="button" className="up-btn up-btn-ghost px-4 py-2.5 text-[0.92rem]" onClick={() => { setOpen(false); setNote(null); }}>Close</button>
      </div>
      {note && <p className={`up-pill mt-4 ${note.ok ? "up-pill-accent" : ""}`}>{note.text}</p>}
    </form>
  );
}
