"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { STAGES } from "@/lib/stages";

/** A search box and a stage filter, nothing more. Changes update the address so the list reloads. */
export default function Filters({ q, stage }: { q: string; stage: string }) {
  const router = useRouter();
  const [text, setText] = useState(q);
  const first = useRef(true);
  const go = (nq: string, ns: string) => {
    const p = new URLSearchParams();
    if (nq.trim()) p.set("q", nq.trim());
    if (ns) p.set("stage", ns);
    router.replace(`/contacted${p.size ? `?${p}` : ""}`);
  };
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const t = setTimeout(() => go(text, stage), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  return (
    <div className="mt-8 flex flex-col gap-3 sm:flex-row">
      <div className="sm:flex-1"><input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search name or company" className="up-input" /></div>
      <div className="sm:w-[210px]"><select value={stage} onChange={(e) => go(text, e.target.value)} className="up-input">
        <option value="">All stages</option>
        {STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
      </select></div>
    </div>
  );
}
