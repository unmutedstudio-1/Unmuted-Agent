import { Suspense } from "react";
import Link from "next/link";
import { requireOwner } from "@/lib/auth";
import { loadHeld } from "@/lib/founders";
import { batchLabel, shortDate } from "@/lib/stages";
import { em, Chevron } from "@/components/ui";
import { Nav } from "@/components/Nav";
import { reviewSave, reviewDrop } from "./actions";

// Founders the self-check held (6.1), with the reason. Approve, edit or drop. The Send Desk
// never shows held founders, so this is the only place to deal with them.

function Field({ name, label, value, rows = 4 }: { name: string; label: string; value?: string; rows?: number }) {
  if (value === undefined || value === null) return null;
  return (
    <label className="mt-4 block">
      <span className="up-mute text-[0.82rem]">{label}</span>
      {rows === 1 ? <input name={name} defaultValue={value} className="up-input mt-1.5" />
        : <textarea name={name} defaultValue={value} rows={Math.min(20, Math.max(rows, value.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 88)), 0) + 1))} className="up-input mt-1.5 leading-relaxed" />}
    </label>
  );
}

function Problems({ judge }: { judge: any }) {
  if (!judge) return null;
  const items: string[] = [];
  for (const [k, label] of [["would_post", "Would they post it?"], ["not_generic", "Not generic"]] as const) {
    const j = judge[k];
    if (j && Number(j.score) < 4) items.push(`${label} scored ${j.score} of 5: ${j.why}`);
  }
  for (const w of judge.wrong_facts ?? []) items.push(`Wrong fact in ${w.where}: ${w.problem}`);
  if (judge.hook_specific && judge.hook_specific.pass === false) items.push(`Hook not specific: ${judge.hook_specific.why}`);
  if (!items.length) return null;
  return <ul className="mt-3 list-disc space-y-1.5 pl-5 text-[0.9rem]">{items.map((t, k) => <li key={k}>{t}</li>)}</ul>;
}

async function Body({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  await requireOwner();
  const q = await searchParams;
  const held = await loadHeld();
  return (
    <main className="mx-auto w-full max-w-[860px] px-5 pb-28 pt-10 sm:pt-16">
      <h1 className="up-display up-rise text-[clamp(2rem,4.6vw,2.8rem)] leading-[1.02]">
        Review. {em(held.length ? `${held.length} held by the self-check.` : "Nothing held.")}
      </h1>
      <p className="up-mute mt-3">Approve sends them into the queue as written. Edit first if a line is off. Drop takes them out for good.</p>
      {q.saved && <p className="up-pill up-pill-accent mt-5">✓ {q.saved}</p>}
      {q.error && <p className="mt-5" style={{ color: "var(--you-fg)" }}>{q.error}</p>}

      <div className="mt-8 space-y-6">
        {held.map((f) => {
          const name = [f.first_name, f.last_name].filter(Boolean).join(" ") || f.company;
          const m = f.messages ?? null, a = f.assets ?? {};
          return (
            <article key={f.id} className="up-card p-5 sm:p-7" style={{ borderRadius: 28 }}>
              <div className="flex flex-wrap items-center gap-2">
                <Link href={`/founder/${f.slug}`} className="up-display text-[1.4rem] hover:underline">{name}</Link>
                <span className="up-mute">· {f.company} · {batchLabel(f.founder_group)}</span>
                <span className="up-mute ml-auto text-[0.82rem]">held {shortDate(f.updated_at)}{f.cost_usd ? ` · $${Number(f.cost_usd).toFixed(2)}` : ""}</span>
              </div>
              <div className="mt-4 rounded-[16px] p-4" style={{ background: "var(--you-bg)" }}>
                <p className="text-[0.84rem] font-medium" style={{ color: "var(--you-fg)" }}>Why it was held</p>
                <p className="mt-1 text-[0.92rem]">{f.status_reason ?? "No reason recorded."}</p>
                <Problems judge={f.checks?.judge} />
              </div>

              {m ? (
                <form action={reviewSave} className="mt-2">
                  <input type="hidden" name="id" value={f.id} />
                  <Field name="hook" label="Hook" value={f.hook ?? ""} rows={2} />
                  <Field name="email_1_subject" label="Email 1 subject" value={m.email_1?.subject} rows={1} />
                  <Field name="email_1_body" label="Email 1" value={m.email_1?.body} rows={9} />
                  <Field name="li_message" label="LinkedIn message (day 3)" value={m.li_message?.text} rows={5} />
                  <Field name="x_dm" label="X DM" value={m.x_dm?.text} rows={4} />
                  {Array.isArray(a.posts) && a.posts.map((p: any, k: number) => (
                    <Field key={k} name={`post_${k}`} label={`Post ${k + 1} (plan page)`} value={p.text} rows={7} />
                  ))}
                  <div className="mt-6 flex flex-wrap gap-2">
                    <button name="mode" value="approve" className="up-btn up-btn-light px-5 py-2.5">Approve <Chevron /></button>
                    <button name="mode" value="save" className="up-btn up-btn-ghost px-5 py-2.5">Save edits only</button>
                  </div>
                </form>
              ) : (
                <p className="up-mute mt-4 text-[0.92rem]">Only researched so far: no messages were written, so there's nothing to approve. Drop them, or ask Claude to write them (about $0.03).</p>
              )}

              <form action={reviewDrop} className="up-line mt-6 flex flex-col gap-2 pt-5 sm:flex-row" style={{ boxShadow: "inset 0 1px 0 var(--line)" }}>
                <input type="hidden" name="id" value={f.id} />
                <input name="reason" placeholder="Why drop? (optional)" className="up-input sm:flex-1" />
                <button className="up-btn up-btn-ghost px-5 py-2.5" style={{ color: "var(--you-fg)" }}>Drop</button>
              </form>
            </article>
          );
        })}
      </div>
    </main>
  );
}

export default function Review({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  return (
    <>
      <Nav active="review" />
      <Suspense fallback={<p className="up-mute mx-auto max-w-[860px] px-5 pt-16">Loading…</p>}>
        <Body searchParams={searchParams} />
      </Suspense>
    </>
  );
}
