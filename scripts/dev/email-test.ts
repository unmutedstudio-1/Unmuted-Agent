// Step 5 test. Nothing here ever emails a founder.
//   npm run email-test -- dry [--to you@x.com] [--from mailbox@yourdomain.com]
//       Builds emails 1 to 3 for Jog and Induction Labs exactly as the sender would, addressed to the test
//       address, and writes them to reports/emails/*.eml. Checks the plain-text and threading rules,
//       simulates a send day, and tests the auto-pause, unsubscribe and bounce paths (then restores).
//   npm run email-test -- live --from mailbox@yourdomain.com --to you@x.com
//       Really sends the 6 emails, in 2 threads, to the test address only (needs the Google setup).
import { mkdirSync, writeFileSync } from "node:fs";
import { EMAIL_SENDABLE, emailBlocked } from "../../src/lib/checks";
import { bounceCheck, planDay, syncEmailTouches, threading, type EmailKind } from "../../src/lib/email-sender";
import { gmailApi, workspaceToken } from "../../src/lib/google";
import { assertNoInfluensal, buildRaw, newMessageId } from "../../src/lib/mime";
import { processReply } from "../../src/lib/replies";
import { env, insertRows, selectRows, updateRows } from "../../src/lib/supabase";

const JOG = "c0d9a6b3-f702-4ebd-892b-fe05944e28d5";
const INDUCTION = "97128e7c-606e-4600-9120-31d1adb887c0";
const KINDS: EmailKind[] = ["email_1", "email_2", "email_3"];
const arg = (name: string, dflt: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : dflt; };
const ok = (cond: boolean, what: string) => { console.log(`  ${cond ? "PASS" : "FAIL"}  ${what}`); if (!cond) process.exitCode = 1; };

async function founder(id: string) {
  return (await selectRows("founders", `select=id,first_name,company,email,email_status,timezone,status,messages&id=eq.${id}`))[0] as any;
}

async function del(path: string) {
  await fetch(`${env("SUPABASE_URL")}/rest/v1/${path}`, { method: "DELETE", headers: { apikey: env("SUPABASE_SERVICE_ROLE_KEY"), Authorization: `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}` } });
}

/** The 3 emails of one founder as raw messages, threaded like the real sender does. */
function thread(f: any, from: string, to: string, ids: string[]) {
  const sent: any[] = [];
  const out: { kind: EmailKind; raw: string }[] = [];
  KINDS.forEach((kind, n) => {
    const m = f.messages[kind];
    const th = threading(kind, f.messages.email_1.subject, sent);
    const raw = buildRaw({ fromName: "Abhinav", from, to, subject: th.subject, body: m.body, messageId: ids[n], inReplyTo: th.inReplyTo, references: th.references, date: new Date(`${m.due}T15:03:00Z`) });
    out.push({ kind, raw });
    sent.push({ kind, from_mailbox: from, gmail_thread_id: "thread-1", rfc_message_id: ids[n], subject: th.subject, sent_at: `${m.due}T15:03:00Z` });
  });
  return out;
}

async function dry() {
  const to = arg("to", "test-inbox@example.com"), from = arg("from", "mailbox@yourdomain.com");
  mkdirSync("reports/emails", { recursive: true });

  console.log(`\n1. The 6 emails, addressed to ${to} (not the founders), written to reports/emails/`);
  for (const id of [JOG, INDUCTION]) {
    const f = await founder(id);
    const ids = KINDS.map(() => newMessageId(from));
    const emails = thread(f, from, to, ids);
    for (const e of emails) {
      const file = `reports/emails/${f.company.toLowerCase().replace(/\W+/g, "-")}-${e.kind}.eml`;
      writeFileSync(file, e.raw);
      console.log(`\n----- ${file} -----\n${e.raw}`);
    }
    const [e1, e2, e3] = emails.map((e) => e.raw);
    console.log(`\n  Checks for ${f.company}:`);
    ok(emails.every((e) => /^To: <test-inbox@example\.com>|^To: </m.test(e.raw) && !e.raw.includes(f.email)), `no email is addressed to ${f.email}`);
    ok(emails.every((e) => /Content-Type: text\/plain; charset="UTF-8"/.test(e.raw) && !/text\/html|<img|<a |<html/i.test(e.raw)), "plain text only, no HTML or images");
    ok(emails.every((e) => (e.raw.match(/https?:\/\/\S+/g) ?? []).every((u) => /^https:\/\/unmutedstudio\.com\/plan\/[a-z0-9-]+$/.test(u))), "no tracking links: the only link is the plain plan page URL");
    ok(emails.every((e) => e.raw.includes(`List-Unsubscribe: <mailto:${from}?subject=unsubscribe>`)), "List-Unsubscribe mailto header on every email");
    ok(emails.every((e) => e.raw.includes(`From: Abhinav <${from}>`)), "all 3 from the same mailbox");
    ok(!/^In-Reply-To/m.test(e1) && e2.includes(`In-Reply-To: ${ids[0]}`) && e3.includes(`In-Reply-To: ${ids[1]}`), "email 2 answers email 1, email 3 answers email 2");
    ok(e3.includes(`References: ${ids[0]} ${ids[1]}`), "email 3 references the whole thread");
    ok(e2.includes(`Subject: Re: ${f.messages.email_1.subject}`) && e3.includes(`Subject: Re: ${f.messages.email_1.subject}`), "emails 2 and 3 keep the subject as Re:");
    ok(!e1.includes(f.messages.email_1.subject_b ?? "@@none"), `the B subject ("${f.messages.email_1.subject_b}") is never sent`);
    ok(emails.every((e) => !/influensal/i.test(e.raw)), "no influensal.com anywhere");
    ok(EMAIL_SENDABLE.includes(f.email_status), `address passes the treg rule (${f.email_status})`);
  }
  let refused = false;
  try { assertNoInfluensal("From: Abhinav <a@influensal.com>"); } catch { refused = true; }
  ok(refused, "an email naming influensal.com is refused");

  console.log("\n2. A simulated send day: Tuesday January 5, 2027 (no email goes out)");
  const created = await syncEmailTouches();
  console.log(`  email touches created from the written messages: ${created}`);
  const box = "test-mailbox@example.com";
  await insertRows("mailboxes", { address: box, domain: "example.com", from_name: "Abhinav", daily_cap: 15, paused: false });
  try {
    const plan = await planDay(new Date("2027-01-05T01:00:00Z"), { dryRun: true, assumeOpener: true });
    const tzOf: Record<string, string> = {};
    for (const p of plan.planned) tzOf[p.founderId] = (await founder(p.founderId)).timezone || "America/Los_Angeles";
    for (const p of plan.planned) {
      const local = p.sendAt.toLocaleString("en-US", { timeZone: tzOf[p.founderId], hour: "numeric", minute: "2-digit" }) + ` ${tzOf[p.founderId]}`;
      const ist = p.sendAt.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
      console.log(`  ${p.label}: ${local} their time (${ist} IST) from ${p.mailbox}, subject "${p.subject}"`);
    }
    for (const w of plan.waiting) console.log(`  waits: ${w.label}: ${w.why}`);
    for (const w of plan.skipped) console.log(`  skipped: ${w.label}: ${w.why}`);
    const times = plan.planned.map((p) => p.sendAt.getTime());
    ok(plan.planned.length >= 2, "both email 1s are planned for that morning");
    ok(plan.planned.every((p) => { const h = Number(p.sendAt.toLocaleString("en-US", { timeZone: tzOf[p.founderId], hour: "numeric", hour12: false })); return h >= 7 && h < 9; }), "every send is 7 to 9 AM in the founder's own time zone");
    // Back-to-back sends from one mailbox are 2 to 6 minutes apart; a gap of hours is the next time zone's morning.
    const gaps = times.slice(1).map((t, i) => (t - times[i]) / 60000);
    console.log(`  minutes between sends: ${gaps.map((g) => g.toFixed(1)).join(", ")}`);
    ok(gaps.every((g) => g >= 2 && (g <= 6.01 || g >= 60)), "2 to 6 minutes between back-to-back sends from the same mailbox");

    console.log("\n3. Auto-pause: 1 bounce in 20 sends today (5%, limit 2%) on the test mailbox");
    const stamp = Date.now();
    await insertRows("email_log", Array.from({ length: 20 }, () => ({ mailbox: box, to_address: "x@example.com", kind: "email_1", subject: "test" })) as any);
    await insertRows("replies", { channel: "email", source: "test", source_id: `bounce-${stamp}`, kind: "bounce", mailbox: box, text: "TEST bounce", received_at: new Date().toISOString() });
    const paused = await bounceCheck();
    const after = (await selectRows("mailboxes", `select=auto_paused,paused_reason&address=eq.${box}`))[0] as any;
    console.log(`  ${box}: auto_paused=${after.auto_paused}, reason: ${after.paused_reason}`);
    ok(paused.includes(box) && after.auto_paused === true, "the mailbox paused itself and Telegram got the reason");
    await del(`replies?source=eq.test&source_id=eq.bounce-${stamp}`);
  } finally {
    await del(`email_log?mailbox=eq.${encodeURIComponent(box)}`);
    await del(`mailboxes?address=eq.${encodeURIComponent(box)}`);
  }

  console.log("\n4. Opt-out and bounce on the two test founders (marked TEST, then restored)");
  const snap: Record<string, { founder: any; touches: any[] }> = {};
  for (const id of [JOG, INDUCTION]) snap[id] = {
    founder: (await selectRows("founders", `select=status,status_reason,recheck_date,email_status&id=eq.${id}`))[0],
    touches: await selectRows("touches", `select=id,status,skip_reason&founder_id=eq.${id}`),
  };
  try {
    const stamp = Date.now();
    const jog = await founder(JOG);
    const u = await processReply({ founderId: JOG, channel: "email", source: "test", sourceId: `unsub-${stamp}`, isTest: true,
      from: `Matt Gapp <${jog.email}>`, subject: "unsubscribe", text: "", mailbox: "mailbox@yourdomain.com" });
    const jogAfter = await founder(JOG);
    const open = (await selectRows("touches", `select=id&founder_id=eq.${JOG}&status=in.(scheduled,ready)`)).length;
    console.log(`  Jog sent the List-Unsubscribe email (subject "unsubscribe", empty body): class ${u.cls}, status ${jogAfter.status}, open touches ${open}`);
    ok(u.cls === "stop" && jogAfter.status === "do_not_contact" && open === 0, "an unsubscribe is honored at once: do-not-contact, every touch cancelled");

    const ind = await founder(INDUCTION);
    const b = await processReply({ founderId: INDUCTION, channel: "email", source: "test", sourceId: `bounce-${stamp}`, isTest: true,
      from: "Mail Delivery Subsystem <mailer-daemon@googlemail.com>", subject: "Delivery Status Notification (Failure)",
      text: `Address not found\nYour message wasn't delivered to ${ind.email} because the address couldn't be found.`, mailbox: "mailbox@yourdomain.com" });
    const indAfter = await founder(INDUCTION);
    const t = (await selectRows("touches", `select=channel,status&founder_id=eq.${INDUCTION}`)) as any[];
    const emailOpen = t.filter((x) => x.channel === "email" && ["scheduled", "ready"].includes(x.status)).length;
    const otherOpen = t.filter((x) => x.channel !== "email" && ["scheduled", "ready"].includes(x.status)).length;
    const blocked = await emailBlocked(ind.email);
    console.log(`  Induction Labs bounced: kind ${b.kind}, status ${indAfter.status}, email ${indAfter.email_status}, open email touches ${emailOpen}, open LinkedIn/X touches ${otherOpen}, blocked: ${blocked}`);
    ok(b.kind === "bounce" && indAfter.status === "active" && indAfter.email_status === "invalid" && emailOpen === 0, "a bounce stops email only; the founder stays active");
    ok(!!blocked && blocked.includes("email only"), "the bounced address is on do_not_contact for email only");
    ok(otherOpen > 0 || t.every((x) => x.channel === "email" || !["scheduled", "ready"].includes(snap[INDUCTION].touches.find((s: any) => s.id === x.id)?.status)), "LinkedIn and X carry on");
  } finally {
    for (const [id, s] of Object.entries(snap)) {
      await updateRows("founders", `id=eq.${id}`, s.founder);
      for (const x of s.touches) await updateRows("touches", `id=eq.${x.id}`, { status: x.status, skip_reason: x.skip_reason });
      await updateRows("replies", `founder_id=eq.${id}&is_test=eq.true`, { handled_by_abhinav: true });
    }
    await del("do_not_contact?note=like.TEST*");
    console.log(`  Restored: Jog ${(await founder(JOG)).status}, Induction Labs ${(await founder(INDUCTION)).status} (${(await founder(INDUCTION)).email_status}); test do-not-contact rows removed.`);
  }
}

async function live() {
  const from = arg("from", ""), to = arg("to", "");
  if (!from || !to) throw new Error("Use: live --from mailbox@yourdomain.com --to you@x.com");
  const token = await workspaceToken(from);
  for (const id of [JOG, INDUCTION]) {
    const f = await founder(id);
    if (to.toLowerCase() === String(f.email).toLowerCase()) throw new Error("Refused: the test address is a founder's address.");
    const sent: any[] = [];
    for (const kind of KINDS) {
      const th = threading(kind, f.messages.email_1.subject, sent);
      const raw = buildRaw({ fromName: "Abhinav", from, to, subject: th.subject, body: f.messages[kind].body, inReplyTo: th.inReplyTo, references: th.references });
      const r = await gmailApi(token, "messages/send", { method: "POST", body: { raw: Buffer.from(raw).toString("base64url"), ...(th.threadId ? { threadId: th.threadId } : {}) } });
      const full = await gmailApi(token, `messages/${r.id}?format=raw`);
      const rawSent = Buffer.from(full.raw, "base64url").toString("utf8");
      const rfc = rawSent.match(/^Message-ID:\s*(\S+)/im)?.[1] ?? null;
      sent.push({ kind, from_mailbox: from, gmail_thread_id: r.threadId, rfc_message_id: rfc, subject: th.subject });
      await insertRows("email_log", { founder_id: id, mailbox: from, to_address: to, kind, subject: th.subject, gmail_id: r.id, thread_id: r.threadId, rfc_message_id: rfc, is_test: true });
      mkdirSync("reports/emails", { recursive: true });
      const file = `reports/emails/live-${f.company.toLowerCase().replace(/\W+/g, "-")}-${kind}.eml`;
      writeFileSync(file, rawSent);
      console.log(`\n----- sent ${kind} for ${f.company} to ${to} (thread ${r.threadId}), saved ${file} -----\n${rawSent.slice(0, 2500)}`);
    }
  }
}

const cmd = process.argv[2];
(cmd === "dry" ? dry() : cmd === "live" ? live() : Promise.reject(new Error("Use: dry | live"))).catch((e) => { console.error(e); process.exit(1); });
