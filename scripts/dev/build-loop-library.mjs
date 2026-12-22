// Reads Abhinav's finished scripts and posts from the brand folder (read only) into content/loop/library.json.
import { readFileSync, writeFileSync } from "node:fs";
const DIR = "C:/Users/admin/Desktop/Personal Brand Research/swipe/";
const read = (f) => readFileSync(DIR + f, "utf8").replace(/\r\n/g, "\n");
const noteAfter = (s) => s.match(/^\s*\n?\*([^*][\s\S]*?)\*\s*$/m)?.[1]?.trim() ?? null;

// X: a day is one big post with a picture, then three small ones
const x = [];
// "## " inside a pasted file is part of the post, not a heading of these notes
const hide = (t) => t.replace(/^```\n[\s\S]*?^```$/gm, (b) => b.replace(/^## /gm, "\u0001"));
const show = (t) => t.replace(/\u0001/g, "## ");
for (const day of hide(read("x_posts.md")).split(/^## (?=(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day$)/m).slice(1)) {
  const clean = day.split(/^## /m)[0], posts = [];
  const parts = clean.split(/^```$/m);
  for (let i = 1; i < parts.length; i += 2) posts.push({
    body: show(parts[i]).trim(), topic: i === 1 ? parts[0].match(/### Big: (.+)/)[1].trim() : null,
    picture: i === 1 ? parts[0].match(/^(?:Picture|Media): (.+)/m)?.[1].trim() ?? null : null,
    note: noteAfter((parts[i + 1] ?? "").split(/^###/m)[0]),
  });
  x.push(posts);
}
const linkedin = hide(read("linkedin_posts.md")).split(/^## \d\. /m).slice(1).map((s) => {
  const p = s.split(/^```$/m);
  return { topic: p[0].split("\n")[0].trim(), picture: p[0].match(/^Picture: (.+)/m)?.[1].replace(/\*\*/g, "").trim() ?? null, body: show(p[1]).trim(), note: noteAfter(p[2] ?? "") };
});

const src = read("reel_scripts.md");
const section = (start) => { const i = src.indexOf(start); if (i < 0) throw new Error(start); const rest = src.slice(i); return rest.slice(0, rest.indexOf("\n### ", 5) > 0 ? rest.indexOf("\n### ", 5) : undefined).split(/\n## /)[0]; };
const spoken = (sec, from) => {
  const quoted = sec.split("\n").filter((l) => l.startsWith(">"));
  if (quoted.length) return quoted.map((l) => l.replace(/^>\s?/, "")).join("\n").trim();
  return sec.slice(sec.indexOf(from)).split(/\n\*(?=[A-Z0-9])/)[0].trim();
};
const S = (key, head, first, extra) => { const sec = section(head); return { key, body: spoken(sec, first), note: noteAfter(sec.slice(sec.search(/\n\*(?=[A-Z0-9][^*])/) >= 0 ? sec.search(/\n\*(?=[A-Z0-9][^*])/) : sec.length)), ...extra }; };
const own = JSON.parse(readFileSync("content/loop/script-extras.json", "utf8"));
const scripts = [
  S("once", "### 1. Correct claude once", "this is how you make claude", { format: "tutorial", title: "claude that learns" }),
  S("checker", "### 2. The checker", "claude wrote both", { format: "tutorial", title: "catch claude lying" }),
  S("levels", "### 3. The five levels", "if you open claude", { format: "tutorial", title: "what level are you?" }),
  S("research", "### 4. Outreach", "i gave claude 100", { format: "tutorial", title: "turn claude into a research team" }),
  S("nightshift", "### 6. The night shift tour", "this is my claude team", { format: "tutorial", title: "my claude night shift" }),
  S("human", "### Moved down: sound human", "claude writes like this", { format: "tutorial", title: "make claude sound human" }),
  S("piles", "### Tutorial: the three piles", "", { format: "tutorial", title: "what to give claude first" }),
  S("pick", "### Advice: pick one", "", { format: "advice", title: "pick one" }),
  S("fourtimes", "### Advice: the task", "", { format: "advice", title: "the task you've explained four times" }),
  S("notool", "### Advice: you don't need", "", { format: "advice", title: "you don't need another ai tool" }),
  S("yourname", "### Advice: if you wouldn't", "", { format: "advice", title: "if you wouldn't put your name on it" }),
].map((s) => ({ ...s, ...(own[s.key] ?? {}), note: [s.note, own[s.key]?.note].filter(Boolean).join(" ") || null }));
writeFileSync("content/loop/library.json", JSON.stringify({ scripts, x, linkedin }, null, 1) + "\n");
console.log(x.map((d) => d.length).join(","), linkedin.length, scripts.map((s) => `${s.key}:${s.body.length}`).join(" "));
