import Link from "next/link";
import ModeToggle from "./ModeToggle";

export const em = (s: string) => <em className="up-serif">{s}</em>;

export function Chevron() {
  return (
    <svg className="up-chev" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M6 3.5 10.5 8 6 12.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="up-display text-[1.15rem]" style={{ fontWeight: 600, letterSpacing: "-0.05em" }}>
      unmuted<span style={{ color: "var(--dot)" }}>.</span>
    </span>
  );
}

export function Nav({ active }: { active: "today" | "desk" | "settings" }) {
  const link = (href: string, label: string, on: boolean) => (
    <Link href={href} className="whitespace-nowrap rounded-full px-2.5 py-1.5 text-[0.86rem] transition-colors sm:px-3 sm:text-[0.9rem]"
      style={{ color: on ? "var(--fg)" : "var(--mute)", background: on ? "var(--ghost)" : "transparent" }}>{label}</Link>
  );
  return (
    <nav className="sticky top-3 z-40 mx-auto mt-3 flex w-[calc(100%-1.5rem)] max-w-[1200px] items-center justify-between rounded-full px-4 py-2"
      style={{ background: "var(--nav)", backdropFilter: "blur(18px) saturate(1.4)", boxShadow: "inset 0 0 0 1px var(--line)" }}>
      <Wordmark />
      <div className="flex items-center gap-1">
        {link("/today", "Today", active === "today")}
        {link("/desk", "Send Desk", active === "desk")}
        {link("/settings", "Settings", active === "settings")}
        <ModeToggle />
      </div>
    </nav>
  );
}
