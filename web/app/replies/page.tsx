import { Suspense } from "react";
import Link from "next/link";
import { requireOwner } from "@/lib/auth";
import { loadInbox } from "@/lib/founders";
import { em } from "@/components/ui";
import { Nav } from "@/components/Nav";
import Inbox from "./Inbox";

// Every reply in one inbox, with its suggested answer (8.8). Bounces and out-of-office are left out.

const TABS = [["waiting", "Waiting"], ["handled", "Handled"], ["all", "All"]] as const;

async function Body({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  await requireOwner();
  const show = (await searchParams).show ?? "waiting";
  const { rows, waiting } = await loadInbox(show);
  return (
    <main className="mx-auto w-full max-w-[860px] px-5 pb-28 pt-10 sm:pt-16">
      <h1 className="up-display up-rise text-[clamp(2rem,4.6vw,2.8rem)] leading-[1.02]">
        Replies. {em(waiting ? `${waiting} waiting for you.` : "All answered.")}
      </h1>
      <div className="mt-8 flex gap-1.5">
        {TABS.map(([k, label]) => (
          <Link key={k} href={k === "waiting" ? "/replies" : `/replies?show=${k}`} className={`up-btn px-4 py-1.5 text-[0.9rem] ${show === k ? "up-btn-light" : "up-btn-ghost"}`}>{label}</Link>
        ))}
      </div>
      {rows.length ? <Inbox rows={rows} /> : <p className="up-mute mt-10">{show === "waiting" ? "No replies waiting." : "No replies yet."}</p>}
    </main>
  );
}

export default function Replies({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  return (
    <>
      <Nav active="replies" />
      <Suspense fallback={<p className="up-mute mx-auto max-w-[860px] px-5 pt-16">Loading…</p>}>
        <Body searchParams={searchParams} />
      </Suspense>
    </>
  );
}
