// Free dry check: YC data, skip checks, dates and message templates. No paid calls.
import { skipReason, codeChecks } from "../../src/lib/checks";
import { emailDates, nextBatchStart, pilotMonday, todayIst, workingDay } from "../../src/lib/dates";
import { buildMessages } from "../../src/lib/messages";
import { getSettings, selectRows } from "../../src/lib/supabase";
import { ycCompany } from "../../src/lib/tools";

const s = await getSettings();
const start = nextBatchStart(todayIst(), s.no_cold_email_window as any);
const [e1, e2, e3] = emailDates(start);
const monday = pilotMonday(e3, {}, 2);
console.log({ today: todayIst(), start, e1, e2, e3, li_msg: workingDay(start, 3), x_dm: workingDay(start, 6), monday });
for (const f of await selectRows("founders", "select=id,yc_company_slug,research")) {
  const yc = await ycCompany(String(f.yc_company_slug));
  const lead = yc.founders.find((x) => /ceo/i.test(x.title)) ?? yc.founders[0];
  const skip = await skipReason({ founderId: String(f.id), company: yc.name, domain: new URL(yc.website).hostname.replace(/^www\./, ""), linkedinUrl: lead?.linkedin_url ?? null, xUrl: lead?.x_url ?? null, industry: (f.research as any)?.pick?.industry ?? null, bio: lead?.bio ?? "" });
  console.log(yc.name, "|", yc.batch, "|", lead?.name, `(${lead?.title})`, "| x:", !!lead?.x_url, "| launches:", yc.launch_urls.length, "| loc:", yc.location, "| skip:", skip?.reason ?? "none");
}
for (const group of ["w27", "after_demo_day"] as const) {
  const m = buildMessages({ group, firstName: "Matt", company: "Jog", slug: "jog-test", emailLine: "CI being the slowest part of shipping", where: "X", emailQuote: group === "w27" ? "not another data broker i swear" : null, xDmTopic: "flaky ci tests", pilotPriceUsd: 1000, pilotMonday: monday, dates: { li_request: start, email_1: e1, li_message: e1, email_2: e2, x_dm: e2, email_3: e3 }, hasX: true, emailValid: true });
  const fake: any = { hook: { text: "x", source_url: "u", id: "q1" }, email_line: "x", where: "X", known_for: "fast CI", topics: [1, 2, 3].map(() => ({ topic: "t", from_id: "q1", their_line: "l" })), audiences: [{ who: "a", needs: "b", where: "x" }, { who: "c", needs: "d", where: "linkedin" }], video_ideas: [1, 2].map(() => ({ hook: "h", covers: "c", ids: ["f1"] })), posts: [1, 2, 3].map(() => ({ text: "word ".repeat(100), ids: ["q1", "f1"] })), x_dm_topic: "flaky ci tests", x_dm_source: "u" };
  const c = codeChecks({ w: fake, ids: new Set(["f1", "q1"]), group, postRule: { count: 3, min: 80, max: 150 }, companyFactIds: new Set(["f1"]), theirIds: new Set(["q1"]), messages: m, emailStatus: "valid", identity: { name: "A", company: "Jog", batch: "B", ycNames: ["A"], ycCompany: "Jog", ycBatch: "B" } });
  console.log(`\n--- ${group} ---\nSUBJECT: ${m.email_1.subject}\n${m.email_1.body}\n\n[email 3]\n${m.email_3.body}\n\nfailing template checks:`, c.filter((x) => !x.pass).map((x) => `${x.check}: ${x.detail}`));
}
