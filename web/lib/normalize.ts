// Same rules as src/lib/normalize.ts, for the Send Desk "Add signal" box.

/** "https://www.linkedin.com/in/Jane-Doe/" -> "linkedin.com/in/jane-doe" */
export function normLinkedin(v?: string | null): string | null {
  const m = (v ?? "").trim().match(/linkedin\.com\/(in|company)\/([^/?#\s]+)/i);
  return m ? `linkedin.com/${m[1].toLowerCase()}/${decodeURIComponent(m[2]).toLowerCase()}` : null;
}

/** "@Jane_Doe" or "https://x.com/Jane_Doe" -> "jane_doe" */
export function normXHandle(v?: string | null): string | null {
  const s = (v ?? "").trim();
  if (!s) return null;
  const m = s.match(/(?:x|twitter)\.com\/(?:#!\/)?@?([A-Za-z0-9_]{1,15})/i);
  const h = (m ? m[1] : s.replace(/^@/, "")).toLowerCase();
  return /^[a-z0-9_]{1,15}$/.test(h) && !["home", "messages", "notifications", "search", "explore", "i"].includes(h) ? h : null;
}
