// Shared by the server queue and the Desk screen. No server code here.
export type Kind = "li_request" | "li_message" | "x_follow" | "x_dm";

export type Card = {
  touchId: string;
  founderId: string;
  kind: Kind;
  channel: "linkedin" | "x";
  day: number;
  warm: boolean;
  test: boolean;
  firstName: string;
  name: string;
  role: string | null;
  company: string;
  batch: string | null;
  headline: string | null;
  photo: string | null;
  big: string;          // 7.2: one plain instruction
  small: string;        // 7.2: what to click, under 12 words
  button: string;
  text: string | null;  // what gets copied (messages, DMs, notes)
  url: string;          // what the main button opens
  fallbackUrl: string | null;
};

/** Section 9 takeover card: a founder who replied and is waiting for Abhinav's answer. */
export type ReplyCard = {
  replyId: string;
  founderId: string;
  firstName: string;
  name: string;
  company: string;
  batch: string | null;
  photo: string | null;
  channel: "email" | "linkedin" | "x" | "plan_page";
  receivedAt: string;
  text: string | null;
  label: string | null;          // what the reply looks like (8.8)
  answer: string | null;         // suggested answer, null while it's being written
  pending: boolean;              // the watcher hasn't classified it yet
  threadUrl: string | null;
  status: string;
  recheck: string | null;
  pageViews: number;
  test: boolean;
};

export type Desk = {
  replies: ReplyCard[];
  cards: Card[];
  paused: { everything: boolean; desk: boolean };
  caps: Record<"li_request" | "x_follow" | "x_dm", { cap: number; used: number }>;
  today: string;
};

/** Seconds per action, from the 7.7 time budget. */
export const SECONDS: Record<Kind, number> = { li_request: 8, li_message: 12, x_follow: 5, x_dm: 10 };
