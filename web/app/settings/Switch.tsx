"use client";
import { useState, useTransition } from "react";
import { setSwitch } from "./actions";

/** One kill switch. `invert` shows "on" when the stored pause flag is false. */
export default function Switch({ k, value, invert, title, help, danger }: { k: string; value: boolean; invert?: boolean; title: string; help: string; danger?: boolean }) {
  const shown = invert ? !value : value;
  const [on, setOn] = useState(shown);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const flip = () => {
    const next = !on;
    setErr(null);
    start(async () => {
      try {
        const r = await setSwitch(k, invert ? !next : next);
        if (r.ok) setOn(next); else setErr(r.error);
      } catch { setErr("Didn't save. Try again."); }
    });
  };
  return (
    <div className="up-line flex items-start justify-between gap-6 py-5">
      <div>
        <p className="font-medium">{title} {danger && on && <span className="up-pill up-pill-you ml-1">On</span>}</p>
        <p className="up-mute mt-1 text-[0.92rem]">{help}</p>
        {err && <p className="mt-2 text-[0.9rem]" style={{ color: "var(--you-fg)" }}>{err}</p>}
      </div>
      <button role="switch" aria-checked={on} aria-label={title} disabled={pending} onClick={flip} className="up-switch mt-1" />
    </div>
  );
}
