// Step 4 test: fake replies on Jog and Induction Labs only, marked as tests.
//   npm run fake-replies -- run       saves both founders' state, then runs the four replies
//   npm run fake-replies -- restore   puts both founders back exactly as they were
// Nothing is sent to any founder: the only output is Telegram alerts to Abhinav.
import { readFileSync, writeFileSync } from "node:fs";
import { parseNotice, matchFounder } from "../../src/lib/notifications";
import { processReply } from "../../src/lib/replies";
import { alert, quietUntil } from "../../src/lib/telegram";
import { selectRows, updateRows } from "../../src/lib/supabase";

const JOG = "c0d9a6b3-f702-4ebd-892b-fe05944e28d5";
const INDUCTION = "97128e7c-606e-4600-9120-31d1adb887c0";
const SNAP = process.env.FAKE_REPLIES_SNAPSHOT ?? "fake-replies-snapshot.json";

async function state(id: string) {
  const f = (await selectRows("founders", `select=company,status,status_reason,recheck_date,email_status&id=eq.${id}`))[0] as any;
  const t = (await selectRows("touches", `select=status&founder_id=eq.${id}`)) as any[];
  const by: Record<string, number> = {};
  for (const x of t) by[x.status] = (by[x.status] ?? 0) + 1;
  return `${f.company}: status ${f.status}${f.recheck_date ? ` (recheck ${f.recheck_date})` : ""}; touches ${JSON.stringify(by)}`;
}

async function run() {
  const snapshot: Record<string, unknown> = {};
  for (const id of [JOG, INDUCTION]) {
    snapshot[id] = {
      founder: (await selectRows("founders", `select=status,status_reason,recheck_date,email_status&id=eq.${id}`))[0],
      touches: await selectRows("touches", `select=id,status,skip_reason&founder_id=eq.${id}`),
    };
  }
  writeFileSync(SNAP, JSON.stringify(snapshot, null, 2));
  console.log("Saved the before-state.\nBEFORE");
  console.log(" ", await state(JOG));
  console.log(" ", await state(INDUCTION));
  const stamp = Date.now();

  console.log("\n1. Jog, email: an out-of-office");
  console.log(await processReply({
    founderId: JOG, channel: "email", source: "test", sourceId: `ooo-${stamp}`, isTest: true,
    from: "Matt Gapp <matt@usejog.com>", subject: "Automatic reply: what Jog could be known for",
    headers: { "auto-submitted": "auto-replied" },
    text: "Thanks for your email. I'm out of the office until January 5 with limited access to email.",
  }));
  console.log("  ", await state(JOG));

  console.log("\n2. Jog, email: interested");
  console.log(await processReply({
    founderId: JOG, channel: "email", source: "test", sourceId: `interested-${stamp}`, isTest: true,
    from: "Matt Gapp <matt@usejog.com>", subject: "Re: what Jog could be known for",
    text: "This is interesting. What does the pilot look like? Happy to see the details.\n\nOn Mon, Jan 5, 2027 at 9:02 AM Abhinav <abhinav@unmutedstudio.com> wrote:\n> Hi Matt,\n> Loved your line on X...",
  }));
  console.log("  ", await state(JOG));

  console.log("\n3. Induction Labs, LinkedIn: \"not now\" (through the notification parser)");
  const notice = parseNotice("LinkedIn <messages-noreply@linkedin.com>", "Jonathan just messaged you",
    "Jonathan Li\nThanks for reaching out. We're heads down on our launch until February, can you check back after that?\nReply\nView message");
  console.log("   parsed:", notice);
  const matched = notice ? await matchFounder(notice) : null;
  console.log("   matched founder:", matched === INDUCTION ? "Induction Labs (correct)" : matched);
  console.log(await processReply({
    founderId: matched, channel: "linkedin", source: "test", sourceId: `notnow-${stamp}`, isTest: true,
    from: notice?.name, subject: "Jonathan just messaged you", text: notice?.text ?? null,
    threadUrl: "https://www.linkedin.com/messaging/",
  }));
  console.log("  ", await state(INDUCTION));

  console.log("\n4. Induction Labs, email: \"stop\"");
  console.log(await processReply({
    founderId: INDUCTION, channel: "email", source: "test", sourceId: `stop-${stamp}`, isTest: true,
    from: "Jonathan Li <jonathan@inductionlabs.com>", subject: "Re: Induction Labs",
    text: "Please remove me from your list.",
  }));
  console.log("  ", await state(INDUCTION));
  const dnc = await selectRows("do_not_contact", "select=email,linkedin_url,company,reason,note&reason=eq.said_stop");
  console.log("   do_not_contact rows with reason said_stop:", dnc);

  console.log("\n5. Quiet hours (23:00 to 08:00 IST)");
  const late = new Date("2026-12-14T18:00:00Z"); // 23:30 IST
  console.log("   23:30 IST holds until:", quietUntil(late)?.toISOString(), "(08:00 IST = 02:30 UTC)");
  console.log("   10:00 IST holds until:", quietUntil(new Date("2026-12-14T04:30:00Z")));
  const held = await alert({ kind: "reply_quiet", text: "[TEST] quiet-hours check: you should NOT see this one", isTest: true, now: late, dedupeKey: `test-quiet-${stamp}` });
  console.log("   a quiet alert at 23:30 IST:", held);
  await updateRows("alerts", `dedupe_key=eq.test-quiet-${stamp}`, { sent_at: new Date().toISOString(), error: "test row, never sent" });
  const pay = await alert({ kind: "payment", loud: true, isTest: true, now: late, dedupeKey: `test-pay-${stamp}`,
    text: "[TEST] 💰 Payment check: a payment at 23:30 IST is NOT held. No real payment happened." });
  console.log("   a payment alert at 23:30 IST:", pay);

  console.log("\n6. Other notification formats (parser only, no database changes)");
  for (const [from, subject, body] of [
    ["X <notify@x.com>", "Matt Gapp (@mattgapp) sent you a Direct Message", "Matt Gapp @mattgapp\nsure, send it over\nView message"],
    ["X <notify@x.com>", "Matt Gapp (@mattgapp) followed you", ""],
    ["LinkedIn <invitations@linkedin.com>", "Jonathan Li has accepted your invitation. Let's start a conversation.", ""],
    ["Someone <news@example.com>", "Weekly digest", "nothing here"],
  ]) console.log("  ", subject, "->", JSON.stringify(parseNotice(from, subject, body)));
}

async function restore() {
  const snapshot = JSON.parse(readFileSync(SNAP, "utf8")) as Record<string, { founder: any; touches: any[] }>;
  for (const [id, s] of Object.entries(snapshot)) {
    await updateRows("founders", `id=eq.${id}`, s.founder);
    for (const t of s.touches) await updateRows("touches", `id=eq.${t.id}`, { status: t.status, skip_reason: t.skip_reason });
    // Test replies stay on record (is_test) but leave the desk.
    await updateRows("replies", `founder_id=eq.${id}&is_test=eq.true`, { handled_by_abhinav: true });
  }
  const removed = await (await fetch(`${process.env.SUPABASE_URL}/rest/v1/do_not_contact?note=like.TEST*`, {
    method: "DELETE", headers: { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY!, Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`, Prefer: "return=representation" },
  })).json();
  console.log(`Removed ${removed.length} test do-not-contact row(s).`);
  console.log(await state(JOG));
  console.log(await state(INDUCTION));
}

const cmd = process.argv[2];
(cmd === "restore" ? restore() : cmd === "run" ? run() : Promise.reject(new Error("Use: run | restore"))).catch((e) => { console.error(e); process.exit(1); });
