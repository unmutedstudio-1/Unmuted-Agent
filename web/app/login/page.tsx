import { Suspense } from "react";
import { sendLink } from "./actions";
import { Wordmark, Chevron, em } from "@/components/ui";

type Q = Promise<{ sent?: string; error?: string }>;

export default function Login({ searchParams }: { searchParams: Q }) {
  return <Suspense><Form searchParams={searchParams} /></Suspense>;
}

async function Form({ searchParams }: { searchParams: Q }) {
  const q = await searchParams;
  return (
    <main className="grid min-h-dvh place-items-center p-6"
      style={{ background: "radial-gradient(70% 50% at 50% 0%, var(--top-light), transparent 70%)" }}>
      <form action={sendLink} className="up-rise w-full max-w-sm space-y-6">
        <Wordmark />
        <h1 className="up-display text-[2.4rem] leading-[1.02]">Send Desk.<br />{em("Owner only.")}</h1>
        {q.sent ? (
          <p className="up-mute">If that address can log in, a link is on its way. Open it on this device.</p>
        ) : (
          <div className="space-y-3">
            {q.error && <p style={{ color: "var(--you-fg)" }}>That link didn&apos;t work. Ask for a new one.</p>}
            <input name="email" type="email" required autoFocus placeholder="Your email" className="up-input" />
            <button className="up-btn up-btn-light w-full justify-center px-6 py-3.5">Email me a login link <Chevron /></button>
          </div>
        )}
      </form>
    </main>
  );
}
