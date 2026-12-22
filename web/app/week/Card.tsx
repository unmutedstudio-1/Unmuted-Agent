"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Giveaway, Item } from "@/lib/loop";
import { addPicture, approveItem, askChange, makeFile, removePicture, saveItem, stopChange, takeBack } from "./actions";
import { Copy } from "./Live";

type R = { ok: true } | { ok: false; error: string };
const KIND: Record<string, string> = { tutorial: "Tutorial", advice: "Advice", big: "Big post", small: "Small post", post: "Post", article: "Article" };
const NAME: Record<string, string> = { x: "X", linkedin: "LinkedIn", instagram: "Instagram" };
const at = (iso: string, tz: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz });
const rows = (t: string, min: number) => Math.min(26, Math.max(min, t.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 80)), 0) + 1));

function Part({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="mt-5"><p className="up-mute text-[0.82rem]">{label}</p><div className="mt-1.5 text-[0.95rem] leading-relaxed">{children}</div></div>;
}
function Box({ name, label, value, min = 2 }: { name: string; label: string; value: string; min?: number }) {
  return <label className="mt-4 block"><span className="up-mute text-[0.82rem]">{label}</span><textarea name={name} defaultValue={value} rows={rows(value, min)} className="up-input mt-1.5 leading-relaxed" /></label>;
}

export default function Card({ i, file, fileMaking, mustFix, look, past }: { i: Item; file: Giveaway | null; fileMaking: boolean; mustFix: string[]; look: string[]; past: boolean }) {
  const router = useRouter();
  const [mode, setMode] = useState<"read" | "edit" | "ask">("read");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<R>, then?: () => void) => start(async () => {
    const r = await fn().catch(() => ({ ok: false as const, error: "That didn't work. Try again." }));
    setErr(r.ok ? null : r.error); if (r.ok) then?.(); router.refresh();
  });
  const ig = i.platform === "instagram", art = i.format === "article", yes = i.status === "approved", gone = i.post_state === "posted" || i.post_state === "sending";
  const B = "up-btn up-btn-ghost px-4 py-2 text-[0.9rem]";

  return (
    <article id={i.id} className="up-card scroll-mt-24 p-5 sm:p-6" style={{ borderRadius: 24, boxShadow: yes ? "inset 0 0 0 1px var(--accent-line)" : undefined }}>
      <div className="flex flex-wrap items-center gap-2 text-[0.84rem]">
        <span className="up-pill">{NAME[i.platform]}</span><span className="up-pill">{KIND[i.format]}</span>
        <span className="up-mute">{at(i.slot_at, "America/New_York")} New York · {at(i.slot_at, "Asia/Kolkata")} yours</span>
        <span className="ml-auto">
          {i.post_state === "posted" ? <span className="up-pill up-pill-accent">Posted</span> : i.post_state === "failed" ? <span className="up-pill up-pill-you">Didn&apos;t go out</span>
            : i.post_state === "skipped" ? <span className="up-pill">Missed its time</span> : i.post_state === "sending" ? <span className="up-pill">Going out</span>
            : yes ? <span className="up-pill up-pill-accent">✓ Approved</span> : <span className="up-mute">Needs your yes</span>}
        </span>
      </div>

      {mode === "edit" ? (
        <form action={(f) => run(() => saveItem(i.id, i.updated_at, f), () => setMode("read"))}>
          {(ig || art) && <Box name="title" label={art ? "Title" : "Words on screen"} value={i.title ?? ""} min={1} />}
          <Box name="body" label={ig ? "What you say" : "Post"} value={i.body} min={4} />
          {ig && <><Box name="caption" label="Caption" value={i.caption ?? ""} min={4} /><Box name="graphics" label="Words for each graphic, one per line" value={i.graphics.join("\n")} /><Box name="screens" label="Screens to record, one per line" value={i.screens.join("\n")} /></>}
          {i.format === "tutorial" && <Box name="giveaway" label="The file the caption promises" value={i.giveaway ?? ""} min={1} />}
          {!ig && <Box name="picture" label="Picture idea" value={i.picture ?? ""} min={1} />}
          <div className="mt-5 flex flex-wrap gap-2"><button disabled={pending} className="up-btn up-btn-light px-5 py-2.5">{pending ? "Saving..." : "Save"}</button><button type="button" className={B} onClick={() => setMode("read")}>Cancel</button></div>
        </form>
      ) : (
        <>
          {(ig || art) && i.title && <p className="up-display mt-4 text-[1.5rem]">{i.title}</p>}
          <p className="mt-4 whitespace-pre-wrap break-words text-[0.98rem] leading-relaxed">{i.body || <span className="up-mute">Nothing written here yet.</span>}</p>
          {i.caption && <Part label="Caption"><p className="whitespace-pre-wrap">{i.caption}</p></Part>}
          {!!i.graphics.length && <Part label="Words for each graphic"><ol className="list-decimal pl-5">{i.graphics.map((g, k) => <li key={k}>{g}</li>)}</ol></Part>}
          {!!i.screens.length && <Part label="Screens to record"><ol className="list-decimal pl-5">{i.screens.map((g, k) => <li key={k}>{g}</li>)}</ol></Part>}
          {!ig && (i.picture || i.image_url) && <Part label="Picture">
            {i.picture && <p>{i.picture}</p>}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {i.image_url && <img src={i.image_url} alt="The picture that goes out with this post" className="mt-2 max-h-72 rounded-[14px]" />}
          </Part>}
        </>
      )}

      {i.format === "tutorial" && mode === "read" && <Part label="The file it promises">
        <p>{i.giveaway}</p>
        <p className="mt-1">{fileMaking ? <span className="up-mute">{file?.reason ?? "Being made"}...</span> : file ? <Link href={`/giveaways?week=${i.week}#${file.id}`} className="underline underline-offset-4">{{ approved: "✓ Approved", ready: "Passed its test. Read it and say yes", held: "Held: not good enough yet", making: "Stopped halfway. Try again" }[file.status]}</Link>
          : <button type="button" className={B} disabled={pending || !!mustFix.length} onClick={() => run(() => makeFile(i.id, null))}>{pending ? "Starting..." : "Make and test the file (up to $1)"}</button>}</p>
      </Part>}

      {mode === "read" && !gone && (mustFix.length > 0 || look.length > 0 || i.note || i.work_error || i.post_error) && (
        <div className="mt-5 rounded-[16px] p-4 text-[0.92rem]" style={{ background: mustFix.length ? "var(--you-bg)" : "var(--ghost)" }}>
          {mustFix.map((m) => <p key={m} className="font-medium" style={{ color: "var(--you-fg)" }}>Fix first: {m}</p>)}
          {!yes && look.map((m) => <p key={m}>Look at this: {m}</p>)}
          {!yes && i.note && <p>Before you say yes: {i.note}</p>}
          {i.work_error && <p>{i.work_error}</p>}
          {i.post_error && <p>{i.post_error} You can copy it and post it by hand.</p>}
        </div>
      )}

      {i.work ? <div className="mt-5 flex items-center gap-3"><span className="up-mute">Changing it the way you asked...</span><button type="button" className={B} disabled={pending} onClick={() => run(() => stopChange(i.id))}>Stop</button></div>
        : mode === "ask" ? (
          <form className="mt-5" action={(f) => run(() => askChange(i.id, String(f.get("note") ?? "")), () => setMode("read"))}>
            <label className="block"><span className="up-mute text-[0.82rem]">What should change?</span><textarea name="note" rows={3} autoFocus className="up-input mt-1.5" placeholder="shorter, and use my own example about..." /></label>
            <div className="mt-3 flex flex-wrap items-center gap-2"><button disabled={pending} className="up-btn up-btn-light px-5 py-2.5">Change it</button><button type="button" className={B} onClick={() => setMode("read")}>Cancel</button><span className="up-mute text-[0.84rem]">About 2 cents.</span></div>
          </form>
        ) : mode === "read" && (
          <div className="mt-5 flex flex-wrap items-center gap-2">
            {!gone && (yes ? <button type="button" disabled={pending} className={B} onClick={() => run(() => takeBack(i.id))}>Take my yes back</button>
              : <button type="button" disabled={pending || !!mustFix.length} className="up-btn up-btn-light px-5 py-2.5" onClick={() => run(() => approveItem(i.id, i.updated_at))}>Approve</button>)}
            {!gone && <button type="button" className={B} onClick={() => setMode("edit")}>Edit</button>}
            {!gone && i.body && <button type="button" className={B} onClick={() => setMode("ask")}>Change with a note</button>}
            {!ig && !art && !gone && (i.image_url ? <button type="button" disabled={pending} className={B} onClick={() => run(() => removePicture(i.id))}>Remove picture</button>
              : <label className={`${B} cursor-pointer`}>{pending ? "Working..." : "Add picture"}<input type="file" accept="image/png,image/jpeg" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (!f) return; const d = new FormData(); d.set("file", f); run(() => addPicture(i.id, d)); e.target.value = ""; }} /></label>)}
            <Copy text={ig ? i.caption ?? "" : i.body} label={ig ? "Copy caption" : "Copy"} />
            {i.post_state === "posted" && i.external_id && <a className="underline underline-offset-4" target="_blank" rel="noopener" href={i.platform === "x" ? `https://x.com/i/web/status/${i.external_id}` : `https://www.linkedin.com/feed/update/${i.external_id}/`}>See it ↗</a>}
          </div>
        )}
      {art && <p className="up-mute mt-3 text-[0.86rem]">Post this one by hand: Articles are made on X itself.</p>}
      {past && !gone && !i.post_state && !ig && !art && <p className="up-mute mt-3 text-[0.86rem]">Its time has passed, so it won&apos;t go out by itself.</p>}
      {err && <p role="alert" className="mt-3 text-[0.92rem]" style={{ color: "var(--you-fg)" }}>{err}</p>}
    </article>
  );
}
