// The Unmuted Loop's rules, shared by the writer (src/lib/loop) and the This week page. No imports, so
// both can use it. mustFix blocks a yes. look is for Abhinav to judge: a human may know better.

export type LoopItem = {
  id: string; week: string; day: string; platform: "instagram" | "x" | "linkedin";
  format: "tutorial" | "advice" | "big" | "small" | "post" | "article"; slot: string; slot_at: string;
  topic: string | null; title: string | null; body: string; caption: string | null;
  graphics: string[]; screens: string[]; picture: string | null; giveaway: string | null; note: string | null;
  facts: string[]; origin: "writer" | "finished"; edited: boolean; status: "draft" | "approved";
  approved_at: string | null; work: "rewriting" | null; work_error: string | null; updated_at: string;
};
export type Words = Pick<LoopItem, "platform" | "format" | "title" | "body" | "caption" | "graphics" | "screens" | "picture" | "giveaway">;

/** Everything the loop may state as fact. From the brand folder's playbook/systems.md and swipe files.
 *  Add a line when something new is true. Never add a number that hasn't been measured. */
export const FACTS: { id: string; text: string }[] = [
  { id: "f1", text: "Claude researched 100 companies (YC founders) and a custom plan was written for each. It cost about 33 cents ($0.33) each, about $33 in total. It reads their website, their posts and interviews." },
  { id: "f2", text: "The research prompt asks for a link next to every fact. No link means it writes 'not found' instead of guessing." },
  { id: "f3", text: "The checker: a second Claude gets the facts and the draft and lists every line the facts don't prove. Up to three repairs, then the draft is held for a person." },
  { id: "f4", text: "Checker test on 14 December: 5 drafts went in, 2 were blocked. One of them had made up what other people think." },
  { id: "f5", text: "A 50-line rules file stops Claude sounding like Claude: banned words (delve, seamless, crucial) and banned shapes ('it's not X, it's Y')." },
  { id: "f6", text: "Claude was asked to study a pile of YouTube videos and said it was done. It had read 15 in full. After a new rule (list every item, note where each point came from) it read 87, with a minute mark on every claim. A script checked 468 of those time marks." },
  { id: "f7", text: "Claude went through about 4,800 posts from people who write about AI and business. On X (1,154 posts), how-to posts got saved about 4 times as much per view as the rest. Short opinions got saved the least." },
  { id: "f8", text: "Abhinav told Claude their scripts sounded robotic, and to never guess facts about them and just ask. Both are now rules in a file it reads every time." },
  { id: "f9", text: "A Claude video editor finds retakes and pauses, cuts them, renders, then writes down every word of the finished video to check none was lost. It learned the style from two videos, 56,069 frames. Time saved has NOT been measured." },
  { id: "f10", text: "A reply finder found 80 posts worth answering and drafted 28 replies. A person reads and sends every reply." },
  { id: "f11", text: "The five levels (Abhinav's own framing): you ask it things, it knows your business, it knows your jobs, it gets checked, it runs without you. Going from one to two takes about twenty minutes (an estimate)." },
  { id: "f12", text: "The three piles (Abhinav's own framing): repeats and goes the same way every time, hard to start but you finish it, someone would be hurt if it wasn't you." },
  { id: "f13", text: "Unmuted is a done-for-you content team for YC founders. Founders give it about one hour a week. It starts with a $1,000 two-week pilot, then $4,000 a month." },
];

/** How to spot each true story in a post, so the same one isn't told five times in a week. */
const TOLD: Record<string, RegExp> = {
  f1: /33 cents|\$0\.33|100 (yc )?(companies|founders|plans)/i, f3: /three (repairs|tries)|second claude/i, f4: /14 december|(5|five) drafts|stopped (2|two)|(2|two) (of them )?(were |got )?(blocked|stopped)|(2|two) (out )?of (5|five)/i,
  f5: /50[- ]lines?/i, f6: /\b87\b|\b468\b|15 in full/i, f7: /4,?800|1,?154/i, f8: /sounded robotic/i, f9: /56,?0\d\d|video editor/i, f10: /80 (posts|worth)|28 replies|reply finder/i,
};
export const storiesIn = (text: string) => Object.keys(TOLD).filter((k) => TOLD[k].test(text));

/** The text outside "double quotes": what Abhinav says, without the prompts they hand over. */
export const outsideQuotes = (t: string) => t.replace(/[“”]/g, '"').split('"').filter((_, k) => k % 2 === 0).join(" ");

const AI_WORDS = ["delve", "seamless", "robust", "leverage", "unlock", "elevate", "foster", "showcase", "moreover", "furthermore", "additionally",
  "crucial", "pivotal", "journey", "game changer", "game-changer", "supercharge", "empower", "here's the thing", "let that sink in", "the truth is", "unpopular opinion"];

const nums = (t: string) => [...t.matchAll(/\$?\d+(?:,\d{3})*(?:\.\d+)?\s?(?:%|x\b|k\b|m\b|cents?\b|percent\b)?/gi)].map((m) => m[0].trim());
// The unit counts: "80 posts" being true doesn't make "80%" true.
const plain = (s: string) => s.toLowerCase().replace(/[,\s]/g, "").replace(/cents?$/, "c").replace(/percent$/, "%");
const factNums = new Set(nums(FACTS.map((f) => f.text).join(" ")).map(plain));

/** Numbers said as fact that aren't in FACTS. Small everyday counts are free. */
export function newNumbers(text: string): string[] {
  return [...new Set(nums(outsideQuotes(text)).filter((n) => {
    const v = Number(plain(n));
    if (/^\d+$/.test(n) && v <= 12) return false;
    return !factNums.has(plain(n));
  }))];
}

export function checkWords(p: Words): { mustFix: string[]; look: string[] } {
  const must: string[] = [], look: string[] = [];
  const ig = p.platform === "instagram";
  const shown = [p.title, p.body, p.caption, ...p.graphics].filter(Boolean).join("\n");
  const own = outsideQuotes(shown);
  if (!p.body.trim()) must.push(ig ? "There are no spoken words yet." : "The post is empty.");
  const gaps = [...own.matchAll(/\[[^\]\n]{2,}\]/g)].map((m) => m[0]);
  if (gaps.length) must.push(`Fill in ${[...new Set(gaps)].slice(0, 3).join(", ")}. Only you know it.`);
  if (/[–—]/.test(shown)) must.push("Has a long dash.");
  if (/\p{Extended_Pictographic}/u.test(shown)) must.push("Has an emoji.");
  if (/(^|\s)#[a-z]\w*/i.test(own)) must.push("Has a hashtag.");
  if (/follow (me )?for more/i.test(shown)) must.push('Says "follow for more".');
  if (/\b(yousef|vendo|gradon|influensal)\b/i.test(shown)) must.push("Names a client.");
  if (/\b(noida|delhi|india)\b/i.test(shown)) must.push("Says where you are.");
  if (/\b(my|our)\s+(revenue|mrr|arr|income|profit)\b|\b(i|we)\s+(just\s+)?(made|hit|crossed)\s+\$\d/i.test(own)) must.push("Talks about your revenue.");
  if (/unmuted[^.\n]{0,60}\b(cheap|ai[- ]made|ai[- ]generated)\b/i.test(own)) must.push("Calls Unmuted cheap or AI-made.");

  const asks = [...(ig ? (p.caption ?? "") : p.body).matchAll(/\bcomment\s+["“”'][^"“”'\n]{1,20}["“”']/gi)];
  if (ig) {
    if (!p.title?.trim()) must.push("Needs the words on screen.");
    if (!p.caption?.trim()) must.push("Needs a caption.");
    if (/unmuted/i.test(shown)) must.push("Mentions Unmuted. Instagram never does.");
    if (p.graphics.some((g) => /\bcomment\s+["“']/i.test(g))) must.push('"comment ..." is on screen. It only goes in the caption and your last spoken line.');
    if (p.format === "tutorial") {
      if (asks.length !== 1) must.push(`The caption needs one "comment ..." line. It has ${asks.length}.`);
      else if (!/\bcomment\s+["“']/i.test((p.caption ?? "").trim().split("\n").filter((l) => l.trim()).at(-1) ?? "")) must.push('The "comment ..." line must be the last line of the caption.');
      if (!p.giveaway?.trim()) must.push("Say which file the caption promises.");
    }
    if (p.format === "advice" && /\bcomment\s+["“']/i.test(`${p.caption}\n${p.body}`)) must.push('Advice posts never ask for a "comment ...".');
  } else if (p.format === "article" && !p.title?.trim()) must.push("Needs a title.");
  else if (p.platform === "linkedin" && asks.length) must.push('LinkedIn posts never ask for a "comment ...". Give the whole thing.');

  if (p.platform === "x" && /[A-Z][a-z]{2,}/.test(own)) look.push(`Capital letters: ${[...new Set(own.match(/\b[A-Z][a-z]{2,}\b/g) ?? [])].slice(0, 3).join(", ")}.`);
  const ai = AI_WORDS.filter((w) => new RegExp(`\\b${w}`, "i").test(own));
  if (ai.length) look.push(`Sounds like AI: ${ai.slice(0, 3).join(", ")}.`);
  const n = newNumbers(shown);
  if (n.length) look.push(`Is this number true? ${n.slice(0, 4).join(", ")}`);
  if (/\b(a|one) (founder|client|customer|friend)( of mine)? (told|asked|said|texted|messaged|sent)\b|\bon a call with\b/i.test(own)) look.push("Tells a story about someone. Only keep it if it happened.");
  if (/\b(looks? like ours|ours looks? like|what ours|(start|top|copy|version) of (ours|mine)|this is (ours|mine)|the exact (one|prompt|file|rules?) (i|we) use)\b/i.test(own)) look.push("Says this is the one you really use. Only keep it if the words are yours.");
  return { mustFix: must, look };
}

// ---------- the week ----------
// US Eastern times (Abhinav's plan, a starting guess). X has a 5th slot for same-day news: nothing is written for it.
export const X_SLOTS = [["x1", "09:00", "big"], ["x2", "12:00", "small"], ["x3", "15:00", "small"], ["x4", "19:00", "small"]] as const;
export const LI_TIME = "15:00", IG_TIME = "19:00";
export const LI_DAYS = [1, 2, 3, 5];                       // days after Monday: Tue, Wed, Thu, Sat
export const IG_DAYS = [[1, "tutorial"], [3, "tutorial"], [5, "advice"]] as const;   // Sunday's life post is Abhinav's own

/** One long X Article every second Friday, from the week of 18 January. X has no way to post these for you: by hand. */
export const articleWeek = (week: string) => week >= "2027-01-18" && Math.round((Date.parse(week) - Date.parse("2027-01-18")) / 604800_000) % 2 === 0;

export const plusDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

/** The moment a US Eastern wall time happens, summer time included. */
export function easternTime(day: string, hm: string): string {
  const guess = Date.parse(`${day}T${hm}:00Z`);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
    .formatToParts(new Date(guess)).map((x) => [x.type, x.value]));
  const seen = Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`);
  return new Date(guess + (guess - seen)).toISOString();
}

export type Slot = Pick<LoopItem, "day" | "platform" | "format" | "slot" | "slot_at">;
export function weekSlots(week: string): Slot[] {
  const out: Slot[] = [];
  for (let k = 0; k < 7; k++) {
    const day = plusDays(week, k);
    for (const [slot, hm, format] of X_SLOTS) out.push({ day, platform: "x", format, slot, slot_at: easternTime(day, hm) });
    if (k === 4 && articleWeek(week)) out.push({ day, platform: "x", format: "article", slot: "art", slot_at: easternTime(day, "10:30") });
    if (LI_DAYS.includes(k)) out.push({ day, platform: "linkedin", format: "post", slot: "li", slot_at: easternTime(day, LI_TIME) });
    const ig = IG_DAYS.find(([d]) => d === k);
    if (ig) out.push({ day, platform: "instagram", format: ig[1], slot: "ig", slot_at: easternTime(day, IG_TIME) });
  }
  return out;
}

/** The Monday of the week a Friday loop writes: always the next Monday. On a weekend that's the coming one too. */
export function nextMonday(today: string): string {
  const wd = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  return plusDays(today, 7 - wd);
}

/** Later than this after its time, a post is skipped: a noon post at 3 lands on top of the next one. */
export const LATE_MIN = 60;

/** The New York date of a moment. */
export const easternDay = (at: Date | string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(at));
