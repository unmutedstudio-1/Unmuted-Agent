import { setFounderStatus, type StatusAction } from "@/lib/status";
import { db } from "@/lib/supabase";

// Telegram calls this when a button under an alert is tapped (spec 9.2 step 5).
// Two locks: Telegram's secret header (set with setWebhook), and Abhinav's own chat id.
// Nobody else's taps or messages change anything.

const ACTIONS: Record<string, { action: StatusAction; label: string }> = {
  i: { action: "interested", label: "Interested" },
  n: { action: "not_now", label: "Not now" },
  l: { action: "lost", label: "Lost" },
};

async function tg(method: string, body: Record<string, unknown>) {
  await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => undefined);
}

export async function POST(req: Request) {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!secret || req.headers.get("x-telegram-bot-api-secret-token") !== secret) return new Response("no", { status: 401 });
  const update = (await req.json().catch(() => null)) as any;
  const owner = String(process.env.TELEGRAM_CHAT_ID ?? "");
  const q = update?.callback_query;
  if (!q) {
    // The idea inbox (13.2a): "idea: ..." from Abhinav's own chat goes to the top of the topic list.
    const m = update?.message;
    if (m && String(m.chat?.id) === owner && String(m.from?.id) === owner && typeof m.text === "string") {
      const idea = m.text.match(/^\s*idea\s*[:\-]\s*([\s\S]{8,})$/i)?.[1]?.trim();
      if (idea) {
        await db().from("content_ideas").insert({ text: idea.slice(0, 2000), source: "telegram" });
        await tg("sendMessage", { chat_id: owner, reply_to_message_id: m.message_id, text: "💡 Saved. It goes to the top of the list for the next posts." });
      } else if (/^\s*idea\s*[:\-]?\s*$/i.test(m.text)) {
        await tg("sendMessage", { chat_id: owner, reply_to_message_id: m.message_id, text: "Send it as: idea: your idea in a sentence or two." });
      }
    }
    return Response.json({ ok: true });
  }
  if (String(q.from?.id) !== owner || String(q.message?.chat?.id) !== owner) {
    await tg("answerCallbackQuery", { callback_query_id: q.id, text: "Not allowed." });
    return Response.json({ ok: true });
  }

  const [, code, founderId] = String(q.data ?? "").split(":");
  const pick = ACTIONS[code];
  if (!pick || !/^[0-9a-f-]{36}$/.test(founderId ?? "")) {
    await tg("answerCallbackQuery", { callback_query_id: q.id });
    return Response.json({ ok: true });
  }
  try {
    const r = await setFounderStatus(founderId, pick.action, "Telegram");
    const note = pick.action === "not_now" && r.recheck ? `, recheck ${r.recheck}` : "";
    await tg("answerCallbackQuery", { callback_query_id: q.id, text: `${r.name} (${r.company}): ${pick.label}${note}` });
    // Keep "Open thread"; replace the three buttons with what was chosen.
    const keep = (q.message?.reply_markup?.inline_keyboard ?? []).filter((row: any[]) => row.some((b) => b.url));
    await tg("editMessageReplyMarkup", {
      chat_id: owner, message_id: q.message.message_id,
      reply_markup: { inline_keyboard: [...keep, [{ text: `✓ ${pick.label}${note}`, callback_data: "x:done" }]] },
    });
  } catch (e) {
    await tg("answerCallbackQuery", { callback_query_id: q.id, text: `Didn't save: ${(e as Error).message}`.slice(0, 190), show_alert: true });
  }
  return Response.json({ ok: true });
}
