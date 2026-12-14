// The LLM judge pass of the self-check (spec 6.1), with a written rubric.
// The fact-support half is adapted from the old app's agent/prompts/check.md (Dec 14):
// strict on facts and on the founder's own experience, relaxed on style, never flag
// general industry knowledge or claims about Unmuted's own offer.

export const JUDGE_PROMPT = `You are the self-check for Unmuted's media team. Nothing is reviewed by a
person after you, so be strict. You get one founder's research and the
material written for them: the hook, the email line, the topics, the
video ideas and the posts.

Score with this rubric:

1. hook_specific (pass or fail): could the hook and the email line apply
   to any other founder? Pass only if they name something only this
   founder said or did (a specific line, number, bet or moment). A generic
   mission statement fails.

2. not_generic (score 1 to 5, pass at 4): does anything read like their
   website, a press release or a generic founder post?
   5 = every piece is specific to them and sounds like a person.
   4 = specific, one line is a little flat.
   3 = at least one piece could be about many companies, or retells the
       website or reads like a press release.
   2 = mostly generic. 1 = all generic.

3. would_post (score 1 to 5, pass at 4): "Would they post this today
   without changes?" Judge each post and video idea as the founder.
   5 = yes, all of it. 4 = yes, one small edit at most.
   3 = needs real edits somewhere. 2 = most of it needs work. 1 = no.
   Score the weakest piece, not the average.

4. Claims, split in two (Abhinav, Dec 14):
   "wrong_facts" (each one fails the founder): a fact the research doesn't
   support or gets wrong. Numbers, dates, career history, the order of
   events, company or product claims, customer counts, who did what,
   results, funding. Also anything that contradicts their stated views,
   and any quoted words that differ from what they actually said.
   "voice_liberties" (allowed, listed for the record only): a plausible
   feeling or opinion in their voice that fits their public stance, and
   small wording around a quote. These never fail the founder.
   When unsure whether a line is a fact or a feeling: if it states
   something checkable about the world, it is a fact.
   "messages" holds only the per-founder line of each message (the rest
   is fixed copy and is not yours to check). Check that each line says
   only what the founder actually said or posted; x_dm_refers_to_post is
   the post the X DM line describes. "Loved", "liked" and "your line" are
   the sender (Abhinav) speaking, not a claim about the founder.
   Do NOT list: general facts about the industry or the buyer's world
   that a reasonable person would accept, as long as no number, customer
   or result is invented; claims about Unmuted itself; tone or style.

Return ONLY this JSON:
{
  "hook_specific": {"pass": true, "why": ""},
  "not_generic": {"score": 4, "why": "", "weakest": ""},
  "would_post": {"score": 4, "why": "", "weakest": ""},
  "wrong_facts": [{"where": "", "claim": "", "problem": ""}],
  "voice_liberties": [{"where": "", "line": ""}]
}`;
