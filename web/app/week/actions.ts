"use server";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/supabase";
import { safe } from "@/lib/safe";
import { startJob } from "@/lib/loop-jobs";
import { goodWeek, loadWeek, making, review, type Giveaway, type Item } from "@/lib/loop";

// The only place in the whole app that can say yes to a post or a file. Nothing else sets "approved".

const done = () => { revalidatePath("/week"); revalidatePath("/giveaways"); return {}; };
const text = (v: FormDataEntryValue | null) => String(v ?? "").replace(/\r\n/g, "\n").trim();
const lines = (v: FormDataEntryValue | null) => text(v).split("\n").map((l) => l.trim()).filter(Boolean);

async function item(id: string): Promise<Item> {
  const { data } = await db().from("loop_items").select("*").eq("id", id).maybeSingle();
  if (!data) throw new Error("That post isn't there any more.");
  return data as Item;
}
const open = (i: Item) => { if (i.post_state === "posted" || i.post_state === "sending") throw new Error("This one already went out."); if (i.work) throw new Error("It's being changed right now. Wait a moment."); return i; };

export async function writeWeekNow(week: string) {
  return safe(async () => {
    await requireOwner();
    if (!goodWeek(week)) throw new Error("That week isn't right.");
    const w = await loadWeek(week);
    if (w.writing) throw new Error("It's already being written.");
    if (w.items.length >= w.total) throw new Error("Every slot is full.");
    const { error } = await db().from("loop_weeks").upsert({ week, status: "idle", message: "Asked for it", updated_at: new Date().toISOString() }, { onConflict: "week" });
    if (error) throw new Error(error.message);
    try { await startJob("loop-write", { week }); }
    catch (e) { await db().from("loop_weeks").update({ message: (e as Error).message }).eq("week", week); throw e; }
    return done();
  });
}

export async function approveItem(id: string, seen: string) {
  return safe(async () => {
    const by = await requireOwner();
    const i = open(await item(id));
    const stop = review(i, []).mustFix;
    if (stop.length) throw new Error(stop[0]);
    // seen is the version on the screen: a yes never covers words that weren't read
    const { data, error } = await db().from("loop_items").update({ status: "approved", approved_at: new Date().toISOString(), approved_by: by })
      .eq("id", id).eq("status", "draft").is("work", null).eq("updated_at", seen).select("id");
    if (error) throw new Error(error.message);
    if (!data?.length) { done(); throw new Error("It changed since you opened it. Read it again."); }
    return done();
  });
}

export async function takeBack(id: string) {
  return safe(async () => {
    await requireOwner(); open(await item(id));
    const { data, error } = await db().from("loop_items").update({ status: "draft", approved_at: null, approved_by: null }).eq("id", id).is("post_state", null).select("id");
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error("Too late: it's already on its way.");
    return done();
  });
}

export async function saveItem(id: string, seen: string, form: FormData) {
  return safe(async () => {
    await requireOwner();
    const i = open(await item(id)), ig = i.platform === "instagram";
    const words = { body: text(form.get("body")), ...(ig ? { title: text(form.get("title")) || null, caption: text(form.get("caption")) || null, graphics: lines(form.get("graphics")), screens: lines(form.get("screens")) } : { picture: text(form.get("picture")) || null }),
      ...(i.format === "article" ? { title: text(form.get("title")) || null } : {}),
      ...(i.format === "tutorial" ? { giveaway: text(form.get("giveaway")) || null } : {}) };
    const { data, error } = await db().from("loop_items").update({ ...words, edited: true, work_error: null }).eq("id", id).is("work", null).eq("updated_at", seen).select("id");
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error("It changed since you opened it. Copy your text, then reload.");
    return done();
  });
}

export async function askChange(id: string, note: string) {
  return safe(async () => {
    await requireOwner(); open(await item(id));
    const n = note.trim();
    if (n.length < 3) throw new Error("Say what to change.");
    const { data } = await db().from("loop_items").update({ status: "draft", approved_at: null, approved_by: null, work: "rewriting", work_error: null }).eq("id", id).is("work", null).is("post_state", null).select("id");
    if (!data?.length) throw new Error("It's being changed or already went out.");
    try { await startJob("loop-rewrite", { id, note: n.slice(0, 1500) }); }
    catch (e) { await db().from("loop_items").update({ work: null }).eq("id", id); throw e; }
    return done();
  });
}

/** Frees a post whose change never came back. */
export async function stopChange(id: string) {
  return safe(async () => { await requireOwner(); await db().from("loop_items").update({ work: null, work_error: "You stopped the change." }).eq("id", id).eq("work", "rewriting"); return done(); });
}

export async function addPicture(id: string, form: FormData) {
  return safe(async () => {
    await requireOwner();
    const i = open(await item(id)), f = form.get("file");
    if (i.platform === "instagram" || i.format === "article") throw new Error("That one is posted by hand.");
    if (!(f instanceof File) || !f.size) throw new Error("Choose a picture.");
    if (f.size > 4 * 1024 * 1024) throw new Error("Pictures can be 4 MB at most.");
    const b = new Uint8Array(await f.arrayBuffer());
    // Look at the file itself, not at what it calls itself.
    const type = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? "image/png" : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? "image/jpeg" : null;
    if (!type) throw new Error("Use a PNG or JPG picture.");
    const sb = db(), path = `${id}/${randomUUID()}.${type === "image/png" ? "png" : "jpg"}`;
    const up = await sb.storage.from("loop-pictures").upload(path, b, { contentType: type });
    if (up.error) throw new Error(up.error.message);
    const { data, error } = await sb.from("loop_items").update({ image_url: sb.storage.from("loop-pictures").getPublicUrl(path).data.publicUrl }).eq("id", id).is("work", null).select("id");
    if (error || !data?.length) throw new Error(error?.message ?? "It didn't save.");
    return done();
  });
}
export async function removePicture(id: string) {
  return safe(async () => { await requireOwner(); open(await item(id)); const { error } = await db().from("loop_items").update({ image_url: null }).eq("id", id); if (error) throw new Error(error.message); return done(); });
}

// ---------- the files ----------
export async function makeFile(itemId: string, note: string | null) {
  return safe(async () => {
    await requireOwner();
    const i = await item(itemId);
    if (i.format !== "tutorial") throw new Error("Only tutorials promise a file.");
    const bad = review(i, []).mustFix;
    if (bad.length) throw new Error(`Fix the script first. ${bad[0]}`);
    const { data: g } = await db().from("loop_giveaways").select("*").eq("item_id", itemId).maybeSingle();
    if (g?.status === "approved") throw new Error("Take your yes back first.");
    if (g && making(g as Giveaway)) throw new Error("It's already being made.");
    await startJob("loop-giveaway", { id: itemId, note: note?.trim().slice(0, 1500) || null });
    return done();
  });
}
export async function approveFile(id: string, seen: string) {
  return safe(async () => {
    const by = await requireOwner();
    const { data, error } = await db().from("loop_giveaways").update({ status: "approved", approved_at: new Date().toISOString(), approved_by: by }).eq("id", id).eq("status", "ready").eq("updated_at", seen).select("id");
    if (error) throw new Error(error.message);
    if (!data?.length) { done(); throw new Error("Only a file that passed its test can get a yes, and it must be the version on your screen. Reload and look again."); }
    return done();
  });
}
export async function takeFileBack(id: string) {
  return safe(async () => { await requireOwner(); const { error } = await db().from("loop_giveaways").update({ status: "ready" }).eq("id", id).eq("status", "approved"); if (error) throw new Error(error.message); return done(); });
}
