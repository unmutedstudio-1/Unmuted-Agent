// Every message in spec section 8, filled in per founder. The copy is fixed in the spec:
// only the placeholders change. Email 1's first line may quote their own words instead of a
// paraphrase (Abhinav, Dec 14): Loved your line on X: "not another data broker i swear".
// Never edit wording here without changing the spec first.

import { longDate, monthDay, type Ymd } from "./dates";

export type Group = "w27" | "after_demo_day";

export type MessageInput = {
  group: Group;
  firstName: string;
  company: string;
  slug: string;
  emailLine: string | null;   // "{what they said}"
  where: string | null;       // "{where}"
  emailQuote?: string | null; // a short piece of their own words, checked verbatim by the caller
  xDmTopic: string | null;    // "{topic}"
  pilotPriceUsd: number;
  pilotMonday: Ymd;           // "{date}" in email 3
  dates: { li_request: Ymd; email_1: Ymd; li_message: Ymd; email_2: Ymd; x_dm: Ymd; email_3: Ymd };
  hasX: boolean;
  emailValid: boolean;
};

const money = (n: number) => `$${n.toLocaleString("en-US")}`;
export const planUrl = (slug: string) => `https://unmutedstudio.com/plan/${slug}`;

export function buildMessages(m: MessageInput) {
  const w27 = m.group === "w27";
  const plan = planUrl(m.slug);
  const emailSkip = m.emailValid ? null : "no usable email (treg said catch-all, risky or invalid, or none found)";

  const email1Body = m.emailLine && m.where
    ? [
        `Hi ${m.firstName},`,
        `${m.emailQuote ? `Loved your line on ${m.where}: "${m.emailQuote}".` : `Loved your line about ${m.emailLine} on ${m.where}.`} ${w27
          ? "Most investors haven't heard you say it yet."
          : "Most of the buyers and hires you need haven't heard you say it yet."}`,
        `We make sure they do. We're your media team: we decide what you should be known for, turn one hour a week of you into short videos and posts, and put them in front of ${w27
          ? "the people deciding your round."
          : "the buyers and hires you need."}`,
        `Two-week pilot, ${money(m.pilotPriceUsd)}, and if you wouldn't post what we make, you get it back. Want me to map out your first two weeks?`,
        `Abhinav`,
      ].join("\n\n")
    : null;

  return {
    li_request: {
      day: 1, due: m.dates.li_request,
      // Sent blank on free LinkedIn; this note is used only once notes are on (Premium).
      note: `Hi ${m.firstName},\n\nI run a media team for YC founders.\n\nWould love to follow what you're building at ${m.company}.`,
    },
    x_follow: { day: 1, due: m.dates.li_request, skip: m.hasX ? null : "no X account" },
    email_1: {
      day: 2, due: m.dates.email_1,
      subject: w27 ? `${m.company} by Demo Day` : `${m.company} after YC`,
      subject_b: `${m.company} videos`, // learning loop variant B (spec 10.4)
      body: email1Body,
      skip: emailSkip ?? (email1Body ? null : "no specific line of theirs"),
    },
    li_message: {
      day: 3, due: m.dates.li_message,
      text: m.emailLine
        ? `Thanks for connecting, ${m.firstName}.\n\nYour line about ${m.emailLine} is the kind of thing we'd build a month of videos and posts around.\n\nHappy to map out what that could look like for ${m.company} if useful.`
        : null,
    },
    email_2: {
      day: 5, due: m.dates.email_2, same_thread: true,
      body: `Hi ${m.firstName},\n\nI went ahead and mapped out your first two weeks with us: what you'd be known for, your first videos and posts, and who they'd reach.\n\nIt's yours either way: ${plan}\n\nAbhinav`,
      skip: emailSkip,
    },
    x_dm: {
      day: 6, due: m.dates.x_dm, only_after_signal: true,
      // No post about their work in the last 60 days: the topic line is left out (Abhinav, Dec 14).
      text: m.hasX
        ? m.xDmTopic
          ? `Hey ${m.firstName}, liked your post on ${m.xDmTopic}.\n\nI mapped out what ${m.company} could be known for, with your first videos and posts.\n\nWant the link?`
          : `Hey ${m.firstName},\n\nI mapped out what ${m.company} could be known for, with your first videos and posts.\n\nWant the link?`
        : null,
      skip: m.hasX ? null : "no X account",
    },
    email_3: {
      day: 10, due: m.dates.email_3, same_thread: true,
      body: `Hi ${m.firstName},\n\nLast note from me on this. ${w27
        ? "If being known by Demo Day matters"
        : "If being known by the buyers and hires you need matters"}, the next pilot starts ${longDate(m.pilotMonday).replace(/^(\w+),/, "$1")}: two weeks for ${money(m.pilotPriceUsd)}, refunded if you wouldn't post what we make.\n\nYour plan stays here either way: ${plan}\n\nAbhinav`,
      pilot_monday: m.pilotMonday,
      pilot_monday_label: `Monday ${monthDay(m.pilotMonday)}`,
      skip: emailSkip,
    },
  };
}
