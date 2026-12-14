// One-off: copies photos for founders already researched into founder-photos storage.
// Re-reads the free public YC page for a fresh avatar link (the saved ones expired).
import { selectRows, updateRows, storePhoto, env } from "../src/lib/supabase";
import { ycCompany } from "../src/lib/tools";

const base = env("SUPABASE_URL");
const rows = await selectRows("founders", "select=id,first_name,last_name,company,yc_company_slug,photo_url&photo_url=not.is.null");
for (const f of rows as any[]) {
  if (String(f.photo_url).startsWith(`${base}/storage/`)) { console.log(`${f.company}: already stored`); continue; }
  let src: string | null = f.photo_url;
  if (f.yc_company_slug) {
    try {
      const yc = await ycCompany(f.yc_company_slug);
      const full = `${f.first_name} ${f.last_name ?? ""}`.trim().toLowerCase();
      src = yc.founders.find((x) => x.name.toLowerCase() === full)?.photo ?? yc.founders.find((x) => x.name.toLowerCase().startsWith(f.first_name.toLowerCase()))?.photo ?? src;
    } catch (e: any) { console.log(`${f.company}: YC page failed (${e.message})`); }
  }
  const url = await storePhoto(f.id, src);
  if (url) await updateRows("founders", `id=eq.${f.id}`, { photo_url: url });
  console.log(`${f.company}: ${url ? "stored" : "no photo (kept initials)"}`);
}
