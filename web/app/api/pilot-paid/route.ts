import { db } from "@/lib/supabase";

// The website's Stripe webhook calls this right after a pilot is paid, so the payment alert
// reaches Telegram at once, at any hour (spec 9.3: payments are never held). The alert itself
// was queued by the database when the pilot was recorded; this only sends unsent payment
// alerts. Locked with PILOT_ALERT_SECRET. If this call fails, the hourly check sends it.

export async function POST(req: Request) {
  const secret = process.env.PILOT_ALERT_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return new Response("no", { status: 401 });

  const sb = db();
  const { data } = await sb.from("alerts").select("id,text,loud").eq("kind", "payment").is("sent_at", null).order("id").limit(10);
  let sent = 0;
  for (const a of data ?? []) {
    const r = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: process.env.TELEGRAM_CHAT_ID, text: a.text, disable_notification: !a.loud }),
    }).catch(() => null);
    const j = r ? ((await r.json().catch(() => null)) as any) : null;
    if (j?.ok) {
      await sb.from("alerts").update({ sent_at: new Date().toISOString(), telegram_message_id: j.result.message_id, error: null }).eq("id", a.id);
      sent++;
    }
  }
  // Start the pilot emails now. Without the key, or if this fails, the hourly check sends them.
  const key = process.env.TRIGGER_SECRET_KEY;
  const mail = key ? await fetch("https://api.trigger.dev/api/v1/tasks/pilot-mail/trigger", {
    method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify({ payload: {} }),
  }).then((r) => r.ok, () => false) : false;
  return Response.json({ sent, mail });
}
