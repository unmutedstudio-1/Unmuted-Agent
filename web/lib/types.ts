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

/** 10.1 warm inbound: someone engaged who isn't a founder we track, with a drafted DM. */
export type WarmPerson = {
  id: string;
  platform: "linkedin" | "x";
  name: string | null;
  handle: string;
  url: string;
  what: string;                  // what they did, in plain words
  draft: string | null;          // null until the hourly job writes it
  seenAt: string;
  test: boolean;
};

/** Signal kinds the Send Desk "Add signal" box offers (10.1). */
export const SIGNAL_CHOICES = [
  { kind: "li_profile_view", label: "Viewed my LinkedIn profile" },
  { kind: "x_follow_back", label: "Followed me on X" },
  { kind: "post_engaged", label: "Replied to or commented on my post" },
  { kind: "manual", label: "Other interest" },
] as const;
export type SignalKind = (typeof SIGNAL_CHOICES)[number]["kind"];

export const SIGNAL_LABEL: Record<string, string> = {
  plan_opened_twice: "opened their plan page twice", plan_minute: "spent a minute on their plan page",
  post_engaged: "replied to or commented on your post", x_follow_back: "followed you on X",
  li_profile_view: "viewed your LinkedIn profile", manual: "showed interest", li_accepted: "accepted your request",
};

export type Desk = {
  replies: ReplyCard[];
  warmInbound: WarmPerson[];
  cards: Card[];
  paused: { everything: boolean; desk: boolean };
  caps: Record<"li_request" | "x_follow" | "x_dm", { cap: number; used: number }>;
  today: string;
};

/** Seconds per action, from the 7.7 time budget. */
export const SECONDS: Record<Kind, number> = { li_request: 8, li_message: 12, x_follow: 5, x_dm: 10 };
