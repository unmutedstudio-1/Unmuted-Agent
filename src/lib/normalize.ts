// Normalisers shared by the do_not_contact import and (later) the pre-send checks,
// so both sides compare values in the same shape.

const FREE_MAIL = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "yahoo.com",
  "icloud.com", "me.com", "proton.me", "protonmail.com", "aol.com",
]);

export function normEmail(v?: string | null): string | null {
  const s = (v ?? "").trim().toLowerCase();
  return s.includes("@") ? s : null;
}

/** Company domain from an email, skipping free-mail providers. */
export function emailDomain(email?: string | null): string | null {
  const e = normEmail(email);
  if (!e) return null;
  const d = e.split("@")[1];
  return d && !FREE_MAIL.has(d) ? d : null;
}

/** "https://www.linkedin.com/in/Jane-Doe/?x=1" -> "linkedin.com/in/jane-doe" */
export function normLinkedin(v?: string | null): string | null {
  const s = (v ?? "").trim();
  if (!s) return null;
  const m = s.match(/linkedin\.com\/(in|company)\/([^/?#\s]+)/i);
  if (!m) return null;
  return `linkedin.com/${m[1].toLowerCase()}/${decodeURIComponent(m[2]).toLowerCase()}`;
}

/** "@Jane_Doe" or "https://x.com/Jane_Doe" -> "jane_doe" */
export function normXHandle(v?: string | null): string | null {
  const s = (v ?? "").trim();
  if (!s) return null;
  const m = s.match(/(?:x|twitter)\.com\/(?:#!\/)?@?([A-Za-z0-9_]{1,15})/i);
  const h = (m ? m[1] : s.replace(/^@/, "")).toLowerCase();
  return /^[a-z0-9_]{1,15}$/.test(h) ? h : null;
}

/** "ChampionEffect, Inc." -> "championeffect". Drops legal suffixes so names match across sources. */
export function normCompany(v?: string | null): string | null {
  let s = (v ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  const suffix = /[\s,]+(inc|incorporated|llc|l\.l\.c|ltd|limited|corp|corporation|co|gmbh|pbc|plc|sas|bv|pte)\.?$/;
  while (suffix.test(s)) s = s.replace(suffix, "");
  s = s.replace(/[.,]+$/, "").trim();
  return s || null;
}
