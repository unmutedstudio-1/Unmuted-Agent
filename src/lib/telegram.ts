// Telegram alerts (spec 9.3). Loud alerts ring; quiet ones arrive silently.
// Between 23:00 and 08:00 IST everything is held until 08:00, except a payment.
// Reads TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID from the environment. Never log either.

import { env, insertIgnore, selectRows, updateRows } from "./supabase";

export type Button = { text: string; url?: string; data?: string };
export type AlertKind = "reply_loud" | "reply_quiet" | "stop" | "payment" | "call" | "morning" | "problem" | "friday";

export async function tg(method: string, body: Record<string, unknown>): Promise<any> {
  const res = await fetch(`https://api.telegram.org/bot${env("TELEGRAM_BOT_TOKEN")}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = (await res.json().catch(() => ({}))) as any;
  if (!j.ok) throw new Error(`Telegram ${method} failed: ${j.description ?? res.status}`);
  return j.result;
}

/** IST clock time "HH:MM" for a moment. */
function istHm(at: Date): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false }).format(at);
}

/** If `at` is inside quiet hours (23:00 to 08:00 IST), the moment they end; otherwise null. */
export function quietUntil(at: Date, start = "23:00", end = "08:00"): Date | null {
  const hm = istHm(at);
  const quiet = start > end ? hm >= start || hm < end : hm >= start && hm < end;
  if (!quiet) return null;
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(at);
  let until = new Date(`${day}T${end}:00+05:30`);
  if (until <= at) until = new Date(until.getTime() + 86400000);
  return until;
}

function keyboard(rows?: Button[][]) {
  if (!rows?.length) return undefined;
  return {
    inline_keyboard: rows.map((r) => r.map((b) => (b.url ? { text: b.text, url: b.url } : { text: b.text, callback_data: b.data }))),
  };
}

async function deliver(row: { id: number; text: string; loud: boolean; buttons: Button[][] | null }) {
  try {
    const m = await tg("sendMessage", {
      chat_id: env("TELEGRAM_CHAT_ID"),
      text: row.text,
      disable_notification: !row.loud,
      link_preview_options: { is_disabled: true },
      reply_markup: keyboard(row.buttons ?? undefined),
    });
    await updateRows("alerts", `id=eq.${row.id}`, { sent_at: new Date().toISOString(), telegram_message_id: m.message_id, error: null });
    return true;
  } catch (e) {
    await updateRows("alerts", `id=eq.${row.id}`, { error: (e as Error).message.slice(0, 300) });
    return false;
  }
}

/**
 * Queue an alert and send it now unless quiet hours hold it. A repeat dedupeKey is ignored,
 * so a problem alerts at most once. Returns "sent", "held" or "duplicate".
 */
export async function alert(a: {
  kind: AlertKind;
  text: string;
  loud?: boolean;
  buttons?: Button[][];
  founderId?: string | null;
  replyId?: string | null;
  dedupeKey?: string;
  isTest?: boolean;
  now?: Date;
}): Promise<"sent" | "held" | "duplicate" | "failed"> {
  const now = a.now ?? new Date();
  const hold = a.kind === "payment" ? null : quietUntil(now);
  const rows = await insertIgnore("alerts", [{
    kind: a.kind,
    loud: !!a.loud,
    text: a.text.slice(0, 4000),
    buttons: a.buttons ?? null,
    founder_id: a.founderId ?? null,
    reply_id: a.replyId ?? null,
    dedupe_key: a.dedupeKey ?? null,
    hold_until: hold?.toISOString() ?? null,
    is_test: !!a.isTest,
  }], "dedupe_key");
  if (!rows.length) return "duplicate";
  if (hold) return "held";
  return (await deliver(rows[0] as any)) ? "sent" : "failed";
}

/** Send everything whose hold has ended (and retry failed sends). Run every few minutes. */
export async function flushHeld(now = new Date()): Promise<number> {
  if (quietUntil(now)) return 0;
  const rows = await selectRows("alerts", `select=id,text,loud,buttons&sent_at=is.null&order=id.asc&limit=50`);
  let n = 0;
  for (const r of rows) if (await deliver(r as any)) n++;
  return n;
}
