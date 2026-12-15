"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { Veto, VetoPost } from "@/lib/content-posts";
import { killPost, restorePost } from "./post-actions";

const KIND: Record<string, string> = { how_to: "How-to", opinion: "Opinion", list: "List", client_lesson: "Client lesson", lead_magnet: "Lead magnet", other: "Post" };
const time = (iso: string, tz: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz });

function Post({ p, live }: { p: VetoPost; live: boolean }) {
  const router = useRouter();
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) => start(async () => {
    const r = await fn(); setMsg(r.ok ? null : r.error ?? "Didn't work."); router.refresh();
  });
  const dim = p.status === "killed" || p.status === "held";
  const long = p.platform === "linkedin" || p.text.length > 600;

  return (
    <li className="up-card p-5" style={{ borderRadius: 22, opacity: dim ? 0.62 : 1 }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex flex-wrap items-center gap-2 text-[0.84rem]">
          <span className="up-pill">{p.platform === "x" ? "X" : "LinkedIn"}</span>
          <span className="up-pill">{KIND[p.kind ?? "other"] ?? "Post"}</span>
          {p.slotAt && <span className="up-mute">{time(p.slotAt, "Asia/Kolkata")} IST{p.platform === "x" && <> · {time(p.slotAt, "America/New_York")} New York</>}</span>}
          {p.test && <span className="up-pill up-pill-you">Test</span>}
        </p>
        <span className="text-[0.84rem]">
          {p.status === "scheduled" && <span className="up-mute">{live ? "Goes out on time" : "Won't post: Posting is off"}</span>}
          {p.status === "killed" && <span className="font-medium">Killed: slot stays empty</span>}
          {p.status === "held" && <span className="font-medium">Held: failed the self-check</span>}
          {p.status === "posted" && (p.url ? <a href={p.url} target="_blank" rel="noopener" className="underline underline-offset-4">Posted ↗</a> : "Posted")}
          {p.status === "failed" && <span className="font-medium" style={{ color: "var(--you-fg)" }}>Didn&apos;t go out</span>}
        </span>
      </div>
      {long ? (
        <details className="mt-3">
          <summary className="cursor-pointer text-[0.95rem] leading-relaxed">{p.text.split("\n").filter(Boolean).slice(0, 2).join(" ")}</summary>
          <p className="mt-3 whitespace-pre-wrap text-[0.93rem] leading-relaxed">{p.text}</p>
        </details>
      ) : (
        <p className="mt-3 whitespace-pre-wrap text-[0.95rem] leading-relaxed">{p.text}</p>
      )}
      {p.status === "held" && p.note && <p className="up-mute mt-3 text-[0.82rem]">{p.note}</p>}
      {p.status === "failed" && p.error && <p className="up-mute mt-3 text-[0.82rem]">{p.error}</p>}
      {(p.canKill || p.canRestore) && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {p.canKill && <button type="button" className="up-btn up-btn-ghost px-4 py-2 text-[0.9rem]" disabled={pending} onClick={() => run(() => killPost(p.id))}>Kill</button>}
          {p.canRestore && <button type="button" className="up-btn up-btn-ghost px-4 py-2 text-[0.9rem]" disabled={pending} onClick={() => run(() => restorePost(p.id))}>Undo kill</button>}
          {msg && <span className="up-mute text-[0.82rem]" role="status">{msg}</span>}
        </div>
      )}
    </li>
  );
}

/** Posts (7.8 and 13.2a): tomorrow's posts show from 9 PM the evening before, with Kill on each. */
export default function Posts({ veto }: { veto: Veto }) {
  const status = !veto.writing
    ? "The content engine is off. Turn it on in Settings and tomorrow's posts are written at 9 PM."
    : !veto.posting
      ? "Posting is off: these are shown for the veto window, and nothing goes out until you turn Posting on in Settings."
      : "They go out on schedule unless you kill one. A killed slot stays empty.";
  return (
    <div>
      <p className="mt-3 text-[0.95rem]">{status}</p>
      {veto.ideasWaiting > 0 && <p className="up-mute mt-1 text-[0.84rem]">{veto.ideasWaiting} idea{veto.ideasWaiting === 1 ? "" : "s"} from Telegram waiting: they go first.</p>}
      {veto.days.map((d) => {
        const x = d.posts.filter((p) => p.platform === "x" && !["held", "rejected"].includes(p.status)).length;
        const li = d.posts.filter((p) => p.platform === "linkedin" && !["held", "rejected"].includes(p.status)).length;
        return (
          <div key={d.day} className="mt-6">
            <p className="font-medium">{d.label} <span className="up-mute font-normal">· {x} X post{x === 1 ? "" : "s"}, {li} LinkedIn</span></p>
            <ul className="mt-3 space-y-3">{d.posts.map((p) => <Post key={p.id} p={p} live={veto.posting} />)}</ul>
          </div>
        );
      })}
      {veto.writing && !veto.days.length && <p className="up-mute mt-3 text-[0.9rem]">Tomorrow&apos;s posts appear here at 9 PM.</p>}
    </div>
  );
}
