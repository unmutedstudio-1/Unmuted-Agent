import Link from "next/link";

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
