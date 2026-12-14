import { normCompany } from "../../src/lib/normalize";
import { selectRows } from "../../src/lib/supabase";
import { ycCompany } from "../../src/lib/tools";
const dnc = await selectRows("do_not_contact", "select=company,domain,linkedin_url");
const names = new Set(dnc.map((d) => d.company)), doms = new Set(dnc.map((d) => d.domain).filter(Boolean)), lis = new Set(dnc.map((d) => d.linkedin_url));
let shown = 0;
for (const b of ["summer-2026", "spring-2026"]) {
  const all = (await (await fetch(`https://yc-oss.github.io/api/batches/${b}.json`)).json()) as any[];
  for (const c of all) {
    if (shown >= 6) break;
    if (c.industry === "Consumer" || names.has(normCompany(c.name)) || doms.has((() => { try { return new URL(c.website).hostname.replace(/^www\./, ""); } catch { return ""; } })())) continue;
    const yc = await ycCompany(c.slug).catch(() => null);
    if (!yc) continue;
    const lead = yc.founders.find((f) => /ceo/i.test(f.title)) ?? yc.founders[0];
    if (!lead || lead.x_url || !lead.linkedin_url || lead.bio.length > 120) continue;
    const li = lead.linkedin_url.toLowerCase().match(/linkedin\.com\/in\/([^/?#]+)/)?.[1];
    if (li && lis.has(`linkedin.com/in/${li}`)) continue;
    shown++;
    console.log(c.slug, "|", yc.batch, "|", c.industry, "|", lead.name, `(${lead.title})`, "| bio:", JSON.stringify(lead.bio), "| launches:", yc.launch_urls.length, "| founders:", yc.founders.length, yc.founders.some((f) => f.x_url) ? "(a co-founder has X)" : "(no one on X)");
  }
}
