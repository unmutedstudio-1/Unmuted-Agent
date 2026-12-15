"use client";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { SECONDS, type Card, type Desk as DeskData } from "@/lib/types";
import { done, skip, notConnected, replied, undo, refresh } from "./actions";
import { Chevron, em } from "@/components/ui";
import ReplyNow, { PasteReply } from "./ReplyNow";
import { AddSignal, WarmInbound } from "./Signals";

const KIND_LABEL: Record<Card["kind"], string> = {
  li_request: "LinkedIn request", li_message: "LinkedIn message", x_follow: "X follow", x_dm: "X DM",
};

type Last = { logId: number; at: number; label: string };

function initials(name: string) {
  return name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
}

function Photo({ c }: { c: Card }) {
  const [bad, setBad] = useState(!c.photo);
  return bad ? (
    <div className="up-display grid h-16 w-16 flex-none place-items-center rounded-full text-[1.2rem]"
      style={{ background: "var(--accent-soft)", color: "var(--accent)", boxShadow: "inset 0 0 0 1px var(--accent-line)" }}>{initials(c.name)}</div>
  ) : (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={c.photo!} alt="" onError={() => setBad(true)} className="h-16 w-16 flex-none rounded-full object-cover"
      style={{ boxShadow: "inset 0 0 0 1px var(--line)" }} />
  );
}

export default function Desk({ initial }: { initial: DeskData }) {
  const [data, setData] = useState(initial);
  const [i, setI] = useState(0);                 // place in the queue (preview browsing when paused)
  const [doneCount, setDoneCount] = useState(0);
  const [copied, setCopied] = useState(false);
  const [skipping, setSkipping] = useState(false);
  const [help, setHelp] = useState(false);
  const [paused, setPaused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<Last | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [notes, setNotes] = useState<string[]>([]);
  const [takeover, setTakeover] = useState<{ card: Card; replyId: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const mine = useRef(new Set<string>());     // touches this tab acted on, so a refresh can tell what vanished on its own

  const locked = data.paused.everything || data.paused.desk;
  const cards = data.cards;
  const c = cards[Math.min(i, Math.max(0, cards.length - 1))] as Card | undefined;
  const channel = c?.channel === "x" ? "X" : "LinkedIn";
  const total = cards.length + doneCount;
  const position = doneCount + Math.min(i, cards.length - 1) + 1;
  const secondsLeft = cards.slice(i).reduce((s, x) => s + SECONDS[x.kind], 0);
  const minutes = Math.max(1, Math.round(secondsLeft / 60));

  const pull = useCallback(async () => {
    try {
      const next = await refresh();
      setData((prev) => {
        const still = new Set(next.cards.map((x) => x.touchId));
        const gone = prev.cards.filter((x) => !still.has(x.touchId) && !mine.current.has(x.touchId));
        const byFounder = [...new Map(gone.map((g) => [g.founderId, g])).values()];
        if (byFounder.length) setNotes((n) => [...n, ...byFounder.map((g) => `${g.firstName} at ${g.company} left the queue (replied or held). Removed.`)]);
        return next;
      });
    } catch { /* keep the current queue; the next refresh tries again */ }
  }, []);

  // U works for 30 seconds after each Done or Skip.
  useEffect(() => {
    if (!last) { setCanUndo(false); return; }
    setCanUndo(true);
    const t = setTimeout(() => setCanUndo(false), Math.max(0, 30000 - (Date.now() - last.at)));
    return () => clearTimeout(t);
  }, [last]);

  // 7.6: refresh every 30 seconds.
  useEffect(() => {
    const t = setInterval(pull, 30000);
    return () => clearInterval(t);
  }, [pull]);

  // 7.4: coming back to the tab puts focus on the page so D works at once.
  useEffect(() => {
    const back = () => root.current?.focus({ preventScroll: true });
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    root.current?.focus({ preventScroll: true });
    return () => { window.removeEventListener("focus", back); document.removeEventListener("visibilitychange", back); };
  }, []);

  const run = useCallback(async (label: string, fn: () => Promise<{ ok: true; logId: number } | { ok: false; error: string }>, removeIds: string[]) => {
    setBusy(true); setError(null);
    try {
      const r = await fn();
      if (!r.ok) { setError(r.error); return false; }
      removeIds.forEach((id) => mine.current.add(id));
      setData((d) => ({ ...d, cards: d.cards.filter((x) => !removeIds.includes(x.touchId)) }));
      setDoneCount((n) => n + removeIds.length);
      setLast({ logId: r.logId, at: Date.now(), label });
      setCopied(false); setSkipping(false);
      return true;
    } catch (e: any) {
      setError(e?.message ?? "That didn't save. Try again.");
      return false;
    } finally { setBusy(false); }
  }, []);

  const open = useCallback(() => {
    if (!c || locked) return;
    // Copy and open inside the same key press, so the browser allows both (7.3).
    if (c.text) { navigator.clipboard.writeText(c.text).then(() => setCopied(true)).catch(() => setCopied(false)); }
    const w = window.open(c.url, "_blank", "noopener");
    if (!w && c.fallbackUrl) window.open(c.fallbackUrl, "_blank", "noopener");
  }, [c, locked]);

  const onKey = useCallback((e: React.KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // Typing in a box (pasting a reply) is never a desk key.
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "TEXTAREA" || tag === "INPUT" || tag === "SELECT") return;
    const k = e.key.toLowerCase();
    if (k === "?") { setHelp((h) => !h); return; }
    if (help && k === "escape") { setHelp(false); return; }
    if (takeover) { if (k === "escape" || k === "enter") setTakeover(null); return; }
    if (locked || !c) {
      // Paused: preview only. Arrow keys browse; nothing is logged.
      if (k === "arrowright" || k === "j") setI((n) => Math.min(n + 1, cards.length - 1));
      if (k === "arrowleft" || k === "k") setI((n) => Math.max(n - 1, 0));
      return;
    }
    if (k === "p") { setPaused((p) => !p); return; }
    if (paused || busy) return;
    if (skipping) {
      if (["1", "2", "3", "4"].includes(k)) {
        const reason = Number(k) as 1 | 2 | 3 | 4;
        const ids = reason === 3 || reason === 4 ? cards.filter((x) => x.founderId === c.founderId).map((x) => x.touchId) : [c.touchId];
        run(["", "Skipped: profile not found", "Skipped: already done", `Skipped ${c.firstName} for today`, `${c.firstName} held: wrong person`][reason],
          () => skip(c.touchId, reason), ids);
      } else if (k === "escape" || k === "s") setSkipping(false);
      return;
    }
    if (k === "enter") { e.preventDefault(); open(); }
    else if (k === "d") run(`Done: ${KIND_LABEL[c.kind]} to ${c.firstName}`, () => done(c.touchId), [c.touchId]);
    else if (k === "s") setSkipping(true);
    else if (k === "n" && c.kind === "li_message") run(`Not connected yet: ${c.firstName} moved to day 7`, () => notConnected(c.touchId), [c.touchId]);
    else if (k === "r") {
      const ids = cards.filter((x) => x.founderId === c.founderId).map((x) => x.touchId);
      const who = c;
      let replyId: string | null = null;
      run(`${c.firstName} replied: every touch stopped`, async () => {
        const r = await replied(c.touchId, c.channel);
        if (r.ok) replyId = r.replyId;
        return r;
      }, ids).then((ok) => { if (ok) { setTakeover({ card: who, replyId }); pull(); } });
    } else if (k === "u" && last && canUndo) {
      setBusy(true);
      undo(last.logId).then(async (r) => {
        if (!r.ok) { setError(r.error); return; }
        setLast(null); setDoneCount(0); mine.current.clear(); setData(await refresh()); setI(0);
      }).catch(() => setError("Couldn't undo.")).finally(() => setBusy(false));
    }
  }, [c, cards, locked, paused, busy, skipping, help, takeover, last, canUndo, open, run, pull]);


  return (
    <div ref={root} tabIndex={-1} onKeyDown={onKey} className="mx-auto w-full max-w-[760px] px-5 pb-24 pt-10 outline-none sm:pt-16">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="flex items-center gap-3 text-[0.8rem] font-medium up-mute">
            <span className="up-serif text-[1.05rem] up-accent">{new Date(`${data.today}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}</span>
            <span className="h-px w-8" style={{ background: "var(--line-strong)" }} />
            Today&apos;s LinkedIn and X actions
          </p>
          <h1 className="up-display mt-3 text-[clamp(2rem,4.6vw,2.8rem)] leading-[1.02]">Send Desk. {em("You press send.")}</h1>
        </div>
        {!locked && cards.length > 0 && (
          <button onClick={() => setPaused((p) => !p)} className="up-btn up-btn-ghost px-4 py-2 text-[0.9rem]">
            {paused ? "Resume" : "Pause"} <span className="up-kbd">P</span>
          </button>
        )}
      </div>

      {locked && (
        <div className="up-card mt-8 flex items-start gap-3 px-5 py-4" style={{ borderRadius: 22 }}>
          <span className="mt-1.5 h-2 w-2 flex-none rounded-full" style={{ background: "var(--accent)" }} />
          <div className="text-[0.95rem]">
            <p>{data.paused.everything ? "Pause everything is on." : "The Send Desk is paused."} {em("Preview only.")}</p>
            <p className="up-mute mt-1">Nothing is logged and no page opens. Browse with ← →. Turn it on in Settings when you&apos;re ready.</p>
          </div>
        </div>
      )}

      {notes.map((n, k) => (
        <p key={k} className="up-pill mt-4">{n}</p>
      ))}

      {/* Section 9: replies come before new sends */}
      <ReplyNow replies={data.replies} onChange={pull} />
      {/* 10.1: people who engaged but aren't founders we track */}
      <WarmInbound people={data.warmInbound} locked={locked} onChange={pull} />
      {(data.replies.length > 0 || data.warmInbound.length > 0) && <p className="up-mute mt-12 text-[0.85rem]">Then today&apos;s actions</p>}

      {!c ? (
        <div className="up-card up-rise mt-8 px-8 py-16 text-center">
          <h2 className="up-display text-[2rem]">Nothing left. {em("Done for today.")}</h2>
          <p className="up-mute mt-3">{doneCount ? `${doneCount} actions logged.` : "No LinkedIn or X actions are due."}</p>
        </div>
      ) : (
        <>
          {/* Progress (7.2) */}
          <div className="mt-8 flex items-center justify-between text-[0.9rem]">
            <span><span className="font-medium">{channel}</span><span className="up-mute"> · {position} of {total} · about {minutes} min left</span></span>
            {c.warm && <span className="up-pill up-pill-accent">Warm</span>}
          </div>
          <div className="up-bar mt-3"><span style={{ width: `${(Math.max(0, position - 1) / Math.max(1, total)) * 100}%` }} /></div>

          {/* The card */}
          <article key={c.touchId} className="up-card up-rise mt-6 p-6 sm:p-9" style={{ opacity: paused ? 0.45 : 1 }}>
            <div className="flex items-center gap-4">
              <Photo c={c} />
              <div className="min-w-0">
                <p className="font-medium">{c.name} <span className="up-mute">· {c.role ?? "Founder"}, {c.company}{c.batch ? ` · YC ${c.batch}` : ""}</span></p>
                {c.headline && <p className="up-mute mt-1 line-clamp-2 text-[0.92rem]">&ldquo;{c.headline}&rdquo;</p>}
              </div>
            </div>

            <div className="mt-8 flex flex-wrap items-center gap-2">
              <span className="up-pill">{KIND_LABEL[c.kind]} · day {c.day}</span>
              {c.test && <span className="up-pill up-pill-you">Test</span>}
            </div>
            <h2 className="up-display mt-3 text-[clamp(1.7rem,4vw,2.3rem)] leading-[1.08]">{c.big}</h2>
            <p className="up-mute mt-2">{c.small}</p>

            {c.text && (
              <div className="mt-6 whitespace-pre-wrap rounded-[18px] px-5 py-4 text-[0.95rem] leading-relaxed"
                style={{ background: "var(--ghost)", boxShadow: "inset 0 0 0 1px var(--ghost-line)" }}>{c.text}</div>
            )}

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <button onClick={open} disabled={locked || paused} className="up-btn up-btn-light px-6 py-3.5">
                {c.button} <span className="up-kbd" style={{ background: "transparent", boxShadow: "inset 0 0 0 1px currentColor", color: "inherit" }}>⏎</span>
              </button>
              {copied && <span className="up-pill up-pill-accent">✓ Copied</span>}
            </div>

            {/* Keys (7.4) */}
            {skipping ? (
              <div className="mt-8 grid gap-2 text-[0.92rem] sm:grid-cols-2">
                {["Profile not found", "Already done", `Skip ${c.firstName} everywhere today`, "Wrong person (goes to held)"].map((t, k) => (
                  <button key={t} disabled={busy} onClick={() => onKey({ key: String(k + 1) } as any)}
                    className="up-btn up-btn-ghost justify-start px-4 py-2.5"><span className="up-kbd">{k + 1}</span>{t}</button>
                ))}
              </div>
            ) : (
              <div className="mt-8 flex flex-wrap gap-2 pt-6 text-[0.9rem]" style={{ boxShadow: "inset 0 1px 0 var(--line)" }}>
                {([
                  ["D", "Done"], ["S", "Skip"], ...(c.kind === "li_message" ? [["N", "Not connected"]] : []), ["R", "They replied"], ["U", "Undo"], ["?", "Keys"],
                ] as [string, string][]).map(([key, label]) => (
                  <button key={key} disabled={(locked && key !== "?") || busy || (key === "U" && !canUndo)}
                    onClick={() => onKey({ key: key.toLowerCase(), preventDefault() {} } as any)}
                    className="up-btn up-btn-ghost px-3.5 py-2">{label} <span className="up-kbd">{key}</span></button>
                ))}
              </div>
            )}
            {locked && cards.length > 1 && (
              <div className="mt-5 flex items-center gap-2 text-[0.9rem]">
                <button onClick={() => setI((n) => Math.max(n - 1, 0))} className="up-btn up-btn-ghost px-3.5 py-2">← Back</button>
                <button onClick={() => setI((n) => Math.min(n + 1, cards.length - 1))} className="up-btn up-btn-ghost px-3.5 py-2">Next <Chevron /></button>
              </div>
            )}
          </article>

          {/* Up next */}
          {cards.length > 1 && (
            <div className="mt-10">
              <p className="up-mute text-[0.85rem]">Up next</p>
              <ul className="mt-3">
                {cards.map((x, k) => k === Math.min(i, cards.length - 1) ? null : (
                  <li key={x.touchId} className="up-line flex items-center justify-between gap-3 py-3 text-[0.92rem]">
                    <span className="truncate">{x.big}</span>
                    <span className="up-mute flex-none">{x.company}{x.test ? " · test" : ""}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      {(last && canUndo) && <p className="up-pill mt-6">{last.label} · U to undo</p>}
      {error && <p className="mt-4 text-[0.92rem]" style={{ color: "var(--you-fg)" }}>{error}</p>}

      {/* 10.1: record a signal the notification emails didn't catch */}
      <AddSignal onAdded={pull} />

      {takeover && (
        <div className="fixed inset-0 z-40 grid place-items-center p-5" style={{ background: "rgba(0,0,0,.55)" }} onClick={() => setTakeover(null)}>
          <div className="up-card up-rise w-full max-w-md p-8" style={{ background: "var(--bg-2)" }} onClick={(e) => e.stopPropagation()}>
            <h3 className="up-display text-[1.7rem] leading-[1.1]">{takeover.card.firstName} replied. {em("It's yours now.")}</h3>
            <p className="up-mute mt-3 text-[0.95rem]">Every email, LinkedIn and X touch for {takeover.card.firstName} is stopped, and nothing else goes out until you set them back to active. Answer on {takeover.card.channel === "x" ? "X" : "LinkedIn"} yourself.</p>
            {takeover.replyId && (
              <PasteReply replyId={takeover.replyId} firstName={takeover.card.firstName} autoFocus onSaved={() => { setTakeover(null); pull(); }} />
            )}
            <button onClick={() => setTakeover(null)} className="up-btn up-btn-ghost mt-4 px-5 py-2.5">{takeover.replyId ? "Skip, back to the desk" : "Back to the queue"} <Chevron /></button>
          </div>
        </div>
      )}

      {help && (
        <div className="fixed inset-0 z-40 grid place-items-center p-5" style={{ background: "rgba(0,0,0,.55)" }} onClick={() => setHelp(false)}>
          <div className="up-card w-full max-w-md p-8" style={{ background: "var(--bg-2)" }}>
            <h3 className="up-display text-[1.5rem]">Keys</h3>
            <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[0.92rem]">
              {[["⏎", "Copy and open"], ["D", "Done, next action"], ["S", "Skip, then 1 to 4"], ["N", "Not connected yet (LinkedIn message)"], ["R", "They replied: stops everything"], ["U", "Undo the last Done or Skip (30 s)"], ["P", "Pause"], ["?", "This list"]].map(([k, t]) => (
                <Fragment key={k}><dt><span className="up-kbd">{k}</span></dt><dd className="up-mute">{t}</dd></Fragment>
              ))}
            </dl>
          </div>
        </div>
      )}
    </div>
  );
}
