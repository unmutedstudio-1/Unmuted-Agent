"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { writeWeekNow } from "./actions";
import { Chevron } from "@/components/ui";

/** Looks again every few seconds while something is being written or tested. */
export function Refresh({ on }: { on: boolean }) {
  const router = useRouter();
  useEffect(() => { if (!on) return; const t = setInterval(() => router.refresh(), 4000); return () => clearInterval(t); }, [on, router]);
  return null;
}

export function WriteButton({ week, label, cost, busy }: { week: string; label: string; cost: string; busy: boolean }) {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div>
      <button type="button" disabled={busy || pending} className="up-btn up-btn-light px-6 py-3" onClick={() => start(async () => { const r = await writeWeekNow(week); setErr(r.ok ? null : r.error); router.refresh(); })}>
        {busy || pending ? "Writing..." : label} <Chevron />
      </button>
      <p className="up-mute mt-2 text-[0.84rem]">{cost}</p>
      {err && <p role="alert" className="mt-2 text-[0.9rem]" style={{ color: "var(--you-fg)" }}>{err}</p>}
    </div>
  );
}

export function Copy({ text, label = "Copy" }: { text: string; label?: string }) {
  const [ok, setOk] = useState(false);
  return <button type="button" className="up-btn up-btn-ghost px-4 py-2 text-[0.9rem]" onClick={async () => { await navigator.clipboard.writeText(text); setOk(true); setTimeout(() => setOk(false), 1600); }}>{ok ? "Copied" : label}</button>;
}
