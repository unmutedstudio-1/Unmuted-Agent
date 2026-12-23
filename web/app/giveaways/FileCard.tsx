"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { Giveaway } from "@/lib/loop";
import { approveFile, makeFile, takeFileBack } from "../week/actions";

export default function FileButtons({ g, making }: { g: Giveaway; making: boolean }) {
  const router = useRouter();
  const [ask, setAsk] = useState(false), [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok: true } | { ok: false; error: string }>) => start(async () => { const r = await fn(); setErr(r.ok ? null : r.error); if (r.ok) setAsk(false); router.refresh(); });
  if (making) return <p className="up-mute mt-5">{g.reason ?? "Being made"}...</p>;
  return (
    <div className="mt-6">
      <div className="flex flex-wrap gap-2">
        {g.status === "approved" ? <button type="button" disabled={pending} className="up-btn up-btn-ghost px-4 py-2" onClick={() => run(() => takeFileBack(g.id))}>Take my yes back</button>
          : <>{g.status === "ready" && <button type="button" disabled={pending} className="up-btn up-btn-light px-5 py-2.5" onClick={() => run(() => approveFile(g.id, g.updated_at))}>Approve the file</button>}
            {g.item_id && <button type="button" disabled={pending} className="up-btn up-btn-ghost px-4 py-2" onClick={() => setAsk(!ask)}>Change with a note</button>}</>}
      </div>
      {ask && <form className="mt-4" action={(f) => run(() => makeFile(g.item_id!, String(f.get("note") ?? "")))}>
        <label className="block"><span className="up-mute text-[0.82rem]">What should change? Leave it empty to just try again.</span><textarea name="note" rows={3} className="up-input mt-1.5" /></label>
        <button disabled={pending} className="up-btn up-btn-light mt-3 px-5 py-2.5">Write it again (about 5 cents)</button>
      </form>}
      {err && <p role="alert" className="mt-3 text-[0.92rem]" style={{ color: "var(--you-fg)" }}>{err}</p>}
    </div>
  );
}
