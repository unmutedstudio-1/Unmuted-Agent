// OpenRouter chat calls with exact cost recorded. Ported from the old app's agent/llm.py.

import { env } from "./supabase";
import type { Spend } from "./spend";

const URL = "https://openrouter.ai/api/v1/chat/completions";

export class LLMError extends Error {}

export async function chat(
  spend: Spend,
  model: string,
  system: string,
  user: string,
  opts: { maxTokens?: number; label?: string; effort?: string } = {},
): Promise<string> {
  const body = {
    model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    max_tokens: opts.maxTokens ?? 6000,
    usage: { include: true },
    reasoning: { effort: opts.effort ?? "low" },
  };
  let lastError = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    spend.check();
    let res: Response;
    try {
      res = await fetch(URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env("OPENROUTER_API_KEY")}`,
          "Content-Type": "application/json",
          "X-Title": "Unmuted Agent v2",
          "HTTP-Referer": "https://unmutedstudio.com",
        },
        body: JSON.stringify(body),
      });
    } catch (e) {
      lastError = `couldn't reach OpenRouter (${(e as Error).message})`;
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
      continue;
    }
    if ([429, 500, 502, 503, 504].includes(res.status)) {
      lastError = `OpenRouter busy (HTTP ${res.status})`;
      await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
      continue;
    }
    if (res.status === 402) throw new LLMError("Out of OpenRouter credit.");
    if (!res.ok) throw new LLMError(`OpenRouter error ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const data = (await res.json()) as any;
    const usage = data.usage ?? {};
    await spend.add(
      "openrouter",
      Number(usage.cost ?? 0),
      `${opts.label ?? ""} ${data.model ?? model} in=${usage.prompt_tokens ?? 0} out=${usage.completion_tokens ?? 0}`.trim(),
    );
    if (data.error) throw new LLMError(`OpenRouter error: ${JSON.stringify(data.error)}`);
    const choice = data.choices?.[0] ?? {};
    const content: string = choice.message?.content ?? "";
    if (choice.finish_reason === "length") throw new LLMError("The model ran out of room before finishing.");
    if (!content.trim()) throw new LLMError(`The model returned nothing (${choice.finish_reason}).`);
    return content;
  }
  throw new LLMError(lastError || "OpenRouter call failed.");
}

/** Pull the JSON object out of a model reply, tolerating ```json fences. */
export function parseJson<T = any>(text: string): T {
  const t = text.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start === -1 || end <= start) throw new LLMError("The model didn't return JSON.");
  try {
    return JSON.parse(t.slice(start, end + 1)) as T;
  } catch (e) {
    throw new LLMError(`The model returned broken JSON (${(e as Error).message}).`);
  }
}

/** One call that must return JSON; retries once with a nudge if it doesn't. */
export async function chatJson<T = any>(
  spend: Spend, model: string, system: string, user: string, opts: { maxTokens?: number; label?: string; effort?: string } = {},
): Promise<T> {
  const raw = await chat(spend, model, system, user, opts);
  try {
    return parseJson<T>(raw);
  } catch {
    const again = await chat(spend, model, system, `${user}\n\nYour last reply wasn't valid JSON. Reply with the JSON object only.`, opts);
    return parseJson<T>(again);
  }
}
