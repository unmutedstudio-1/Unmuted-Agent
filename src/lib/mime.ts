// Plain-text emails (spec 10.5 and 11): no HTML, no images, no tracking pixels, no link rewriting.
// Every email carries a List-Unsubscribe mailto header. Nothing here ever names influensal.com.

import { randomBytes } from "node:crypto";

export type OutEmail = {
  fromName: string;
  from: string;
  to: string;
  cc?: string | null;
  unsubscribe?: boolean;    // false for customer emails (pilots); every other email carries the header
  subject: string;
  body: string;
  messageId?: string;       // ours; Gmail may replace it, so the sender reads back the real one
  inReplyTo?: string | null;
  references?: string[];
  date?: Date;
};

const ascii = (s: string) => /^[\x20-\x7e]*$/.test(s);

/** RFC 2047 for a header value that isn't plain ASCII. */
function encodeWord(s: string): string {
  return ascii(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;
}

/** Quoted-printable (RFC 2045), used only when the body has characters beyond ASCII. */
export function quotedPrintable(text: string): string {
  const out: string[] = [];
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    let enc = "";
    for (const byte of Buffer.from(line, "utf8")) {
      enc += (byte >= 33 && byte <= 126 && byte !== 61) || byte === 32 ? String.fromCharCode(byte) : `=${byte.toString(16).toUpperCase().padStart(2, "0")}`;
    }
    if (enc.endsWith(" ")) enc = `${enc.slice(0, -1)}=20`;
    // Soft line breaks keep every line at 76 characters or fewer, never splitting an =XX.
    while (enc.length > 76) {
      let cut = 75;
      if (enc[cut - 1] === "=") cut -= 1; else if (enc[cut - 2] === "=") cut -= 2;
      out.push(`${enc.slice(0, cut)}=`);
      enc = enc.slice(cut);
    }
    out.push(enc);
  }
  return out.join("\r\n");
}

export function newMessageId(fromAddress: string): string {
  const domain = fromAddress.split("@")[1] ?? "localhost";
  return `<${Date.now().toString(36)}.${randomBytes(9).toString("hex")}@${domain}>`;
}

/** Refuses anything that names influensal.com, in any header or the body (spec 11.1). */
export function assertNoInfluensal(raw: string): void {
  if (/influensal/i.test(raw)) throw new Error("Refused: this email mentions influensal.com, which is never used for sending.");
}

/** The full RFC 5322 message, as sent. */
export function buildRaw(m: OutEmail): string {
  const lines = (m.body ?? "").replace(/\r\n/g, "\n").trimEnd();
  const plain = ascii(lines.replace(/\n/g, " ")) && lines.split("\n").every((l) => l.length <= 900);
  const headers = [
    `From: ${encodeWord(m.fromName)} <${m.from}>`,
    `To: <${m.to}>`,
    ...(m.cc ? [`Cc: <${m.cc}>`] : []),
    `Subject: ${encodeWord(m.subject)}`,
    `Date: ${(m.date ?? new Date()).toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: ${m.messageId ?? newMessageId(m.from)}`,
    ...(m.inReplyTo ? [`In-Reply-To: ${m.inReplyTo}`] : []),
    ...(m.references?.length ? [`References: ${m.references.join(" ")}`] : []),
    ...(m.unsubscribe === false ? [] : [`List-Unsubscribe: <mailto:${m.from}?subject=unsubscribe>`]),
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    `Content-Transfer-Encoding: ${plain ? "7bit" : "quoted-printable"}`,
  ];
  const body = plain ? lines.replace(/\n/g, "\r\n") : quotedPrintable(lines);
  const raw = `${headers.join("\r\n")}\r\n\r\n${body}\r\n`;
  assertNoInfluensal(raw);
  return raw;
}
