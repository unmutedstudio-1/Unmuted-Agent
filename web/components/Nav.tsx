import { Suspense, cache } from "react";
import Link from "next/link";
import { io } from "next/cache";
import { db } from "@/lib/supabase";
import ModeToggle from "./ModeToggle";
import { Wordmark } from "./ui";

// The dashboard menu: down the left on a computer, a top bar with a menu on a phone.
export type NavKey = "today" | "week" | "giveaways" | "desk" | "contacted" | "replies" | "review" | "pilots" | "settings";
const ITEMS: { key: NavKey; href: string; label: string }[] = [
  { key: "today", href: "/today", label: "Today" },
  { key: "week", href: "/week", label: "This week" },
  { key: "giveaways", href: "/giveaways", label: "Giveaways" },
  { key: "desk", href: "/desk", label: "Send Desk" },
  { key: "contacted", href: "/contacted", label: "Contacted" },
  { key: "replies", href: "/replies", label: "Replies" },
  { key: "review", href: "/review", label: "Review" },
  { key: "pilots", href: "/pilots", label: "Pilots" },
  { key: "settings", href: "/settings", label: "Settings" },
];

const counts = cache(async (): Promise<Partial<Record<NavKey, number>>> => {
  await io();
  const sb = db();
  const [{ count: replies }, { count: held }, { count: drafts }] = await Promise.all([
    sb.from("replies").select("id", { count: "exact", head: true }).eq("kind", "reply").eq("handled_by_abhinav", false).not("founder_id", "is", null),
    sb.from("founders").select("id", { count: "exact", head: true }).eq("status", "held"),
    sb.from("pilot_emails").select("id", { count: "exact", head: true }).eq("status", "draft"),
  ]);
  return { replies: replies ?? 0, review: held ?? 0, pilots: drafts ?? 0 };
});

async function Badge({ k }: { k: NavKey }) {
  const n = (await counts())[k];
  return n ? <span className="up-pill up-pill-accent ml-auto px-2 py-0 text-[0.72rem]">{n}</span> : null;
}

function Items({ active }: { active: NavKey }) {
  return (
    <>
      {ITEMS.map((i) => (
        <Link key={i.key} href={i.href} className="flex items-center gap-2 whitespace-nowrap rounded-full px-3.5 py-2 text-[0.92rem] transition-colors"
          style={{ color: active === i.key ? "var(--fg)" : "var(--mute)", background: active === i.key ? "var(--ghost)" : "transparent" }}>
          {i.label}
          {(i.key === "replies" || i.key === "review" || i.key === "pilots") && <Suspense fallback={null}><Badge k={i.key} /></Suspense>}
        </Link>
      ))}
    </>
  );
}

export function Nav({ active }: { active: NavKey }) {
  return (
    <>
      {/* computer */}
      <aside className="up-side fixed inset-y-3 left-3 z-40 hidden w-[208px] flex-col rounded-[26px] p-3 lg:flex"
        style={{ background: "var(--nav)", backdropFilter: "blur(18px) saturate(1.4)", boxShadow: "inset 0 0 0 1px var(--line)" }}>
        <div className="px-3.5 pb-5 pt-2"><Wordmark /></div>
        <nav className="flex flex-col gap-0.5"><Items active={active} /></nav>
        <div className="mt-auto px-1.5"><ModeToggle /></div>
      </aside>
      {/* phone and tablet */}
      <div className="sticky top-3 z-40 mx-auto mt-3 flex w-[calc(100%-1.5rem)] items-center justify-between rounded-full px-4 py-2 lg:hidden"
        style={{ background: "var(--nav)", backdropFilter: "blur(18px) saturate(1.4)", boxShadow: "inset 0 0 0 1px var(--line)" }}>
        <Wordmark />
        <div className="flex items-center gap-1">
          <details className="up-menu relative">
            <summary className="up-btn up-btn-ghost cursor-pointer list-none px-4 py-1.5 text-[0.9rem]">{ITEMS.find((i) => i.key === active)?.label} ▾</summary>
            <nav className="up-card absolute right-0 mt-2 flex w-[210px] flex-col gap-0.5 p-2" style={{ borderRadius: 20 }}><Items active={active} /></nav>
          </details>
          <ModeToggle />
        </div>
      </div>
    </>
  );
}
