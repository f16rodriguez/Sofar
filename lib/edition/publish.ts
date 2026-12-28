// Publishing one chapter (the writer's side of the public edition).
//
// The order is the point. The writer settles every name, reads the exact text
// a stranger will read, and approves that text. The approval carries a
// fingerprint of what was on the page; if a revision or a changed name has
// altered the text since, nothing is published and they are shown it again.
//
// Published text is a copy. Accepting a revision in the private book does not
// touch it, and taking a chapter down deletes it.

import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getChapterBody } from "../repo";
import { log } from "../log";
import {
  applyNames,
  findNames,
  leaks,
  replacementProblem,
  undecided,
  type Decisions,
  type FoundName,
  type NamedPerson,
} from "./names";

/**
 * Who may publish. A public page about real people is not something to switch
 * on for everyone at once: the first writers are chosen by hand, and until
 * there is a check for the things that must never be public, choosing them is
 * the check. Same rule as sign-in — unset means nobody.
 */
export function isPublisher(email: string): boolean {
  const allowed = (process.env.SOFAR_PUBLISHERS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return allowed.includes(email.trim().toLowerCase());
}

/** True once anyone can publish — the public side exists at all. */
export const publishingOpen = (): boolean => Boolean((process.env.SOFAR_PUBLISHERS ?? "").trim());

export interface Edition {
  id: string;
  user_id: string;
  slug: string;
  pen_name: string;
  line: string | null;
  status: "open" | "closed";
}

const EDITION = "id, user_id, slug, pen_name, line, status";
const fail = (what: string, error: { code?: string; message: string }) => new Error(`${what} failed: ${error.code ?? error.message}`);

export async function editionOf(db: SupabaseClient, userId: string): Promise<Edition | null> {
  const { data, error } = await db.from("editions").select(EDITION).eq("user_id", userId).maybeSingle();
  if (error) throw fail("edition read", error);
  return data as Edition | null;
}

export function slugFor(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
}

export type SaveEditionResult = { ok: true } | { ok: false; reason: "name" | "line" | "address" | "taken" };

/** Create the edition, or change its name and line. The address is set once: links to it are out in the world. */
export async function saveEdition(
  db: SupabaseClient,
  userId: string,
  input: { penName: string; line: string; slug?: string },
): Promise<SaveEditionResult> {
  const pen_name = input.penName.trim().slice(0, 80);
  if (!pen_name) return { ok: false, reason: "name" };
  const line = input.line.trim().slice(0, 200) || null;
  // The line is as public as any chapter, and nobody else will look at it.
  if (line && leaks(line, await people(db, userId)).length > 0) return { ok: false, reason: "line" };

  if (await editionOf(db, userId)) {
    const { error } = await db.from("editions").update({ pen_name, line }).eq("user_id", userId);
    if (error) throw fail("edition save", error);
    return { ok: true };
  }
  const slug = slugFor(input.slug?.trim() || pen_name);
  if (slug.length < 3) return { ok: false, reason: "address" };
  const { error } = await db.from("editions").insert({ user_id: userId, slug, pen_name, line });
  if (error?.code === "23505") return { ok: false, reason: "taken" };
  if (error) throw fail("edition create", error);
  return { ok: true };
}

/** Close hides every page at once and keeps the followers; open brings it back. */
export async function setEditionStatus(db: SupabaseClient, userId: string, status: "open" | "closed"): Promise<void> {
  const { error } = await db.from("editions").update({ status }).eq("user_id", userId);
  if (error) throw fail("edition status", error);
}

export interface Preview {
  chapterId: string;
  kind: "prologue" | "chapter" | "interlude";
  version: number;
  found: FoundName[];
  decisions: Decisions;
  waiting: FoundName[];
  /** Null while any name is unsettled: there is nothing safe to show yet. */
  text: { title: string; body: string; fingerprint: string } | null;
}

async function people(db: SupabaseClient, userId: string): Promise<NamedPerson[]> {
  const { data, error } = await db.from("memory_people").select("label, relationship").eq("user_id", userId);
  if (error) throw fail("people read", error);
  return (data ?? []) as NamedPerson[];
}

export async function preview(db: SupabaseClient, edition: Edition, chapterId: string): Promise<Preview | null> {
  const userId = edition.user_id;
  const [{ data: chapter, error }, body, known, { data: user }, { data: places }, { data: names, error: ne }] = await Promise.all([
    db.from("chapters").select("id, title, kind, status, version").eq("id", chapterId).eq("user_id", userId).maybeSingle(),
    getChapterBody(db, chapterId),
    people(db, userId),
    db.from("users").select("book_name, birthplace, current_city, prior_cities").eq("id", userId).maybeSingle(),
    db.from("memory_places").select("label").eq("user_id", userId),
    db.from("edition_names").select("original, replacement").eq("user_id", userId),
  ]);
  if (error) throw fail("chapter read", error);
  if (ne) throw fail("names read", ne);
  // Only a chapter its writer has read, and never "So far": that one is the
  // open questions, rewritten as they change, and it stays private.
  if (!chapter || body === null || chapter.status !== "canon" || chapter.kind === "sofar") return null;

  const title = chapter.title as string;
  const found = findNames(
    { title, body },
    {
      people: known,
      bookName: user?.book_name ?? null,
      penName: edition.pen_name,
      places: [
        user?.birthplace,
        user?.current_city,
        ...((user?.prior_cities as string[] | null) ?? []),
        ...(places ?? []).map((p) => p.label as string),
      ].filter((p): p is string => Boolean(p)),
    },
  );
  const decisions: Decisions = new Map((names ?? []).map((n) => [n.original as string, n.replacement as string | null]));
  const waiting = undecided(found, decisions);

  let text: Preview["text"] = null;
  if (waiting.length === 0) {
    const publicTitle = applyNames(title, found, decisions);
    const publicBody = applyNames(body, found, decisions);
    if (leaks(`${publicTitle}\n\n${publicBody}`, known).length === 0) {
      const fingerprint = crypto.createHash("sha256").update(JSON.stringify([publicTitle, publicBody])).digest("hex");
      text = { title: publicTitle, body: publicBody, fingerprint };
    }
  }
  return {
    chapterId,
    kind: chapter.kind as Preview["kind"],
    version: chapter.version as number,
    found,
    decisions,
    waiting,
    text,
  };
}

/**
 * Save what the writer decided about the names in one chapter. Choices hold
 * for the whole edition, so someone is called the same thing in every
 * chapter. Returns what is wrong, by name; the rest is saved.
 */
export async function saveNames(
  db: SupabaseClient,
  edition: Edition,
  chapterId: string,
  choices: Map<string, { keep: boolean; as: string }>,
): Promise<Map<string, string>> {
  const problems = new Map<string, string>();
  const p = await preview(db, edition, chapterId);
  if (!p) return problems;
  const known = await people(db, edition.user_id);

  const rows: { user_id: string; original: string; replacement: string | null }[] = [];
  for (const n of p.found) {
    const choice = choices.get(n.original);
    if (!choice) continue;
    // "Keep" starts ticked for places the book knows, so someone can type a
    // new name and leave the tick. What they typed is the decision — unless it
    // is only the old stand-in still sitting there, and the tick is what's new.
    const typed = choice.as.trim();
    const untouched = typed === "" || typed === p.decisions.get(n.original);
    if (choice.keep && untouched && n.kind !== "person") {
      rows.push({ user_id: edition.user_id, original: n.original, replacement: null });
      continue;
    }
    const problem = replacementProblem(choice.as, known);
    if (problem) {
      // An empty "other" is simply not answered yet; the list already says so.
      problems.set(n.original, !choice.as.trim() && n.kind !== "person" ? "Change it or keep it." : problem);
      continue;
    }
    rows.push({ user_id: edition.user_id, original: n.original, replacement: choice.as.trim() });
  }
  if (rows.length > 0) {
    const { error } = await db.from("edition_names").upsert(rows, { onConflict: "user_id,original" });
    if (error) throw fail("names save", error);
  }
  return problems;
}

export type PublishResult =
  | { ok: true; position: number; again: boolean }
  | { ok: false; reason: "not found" | "names" | "changed" };

export async function publishChapter(
  db: SupabaseClient,
  edition: Edition,
  chapterId: string,
  fingerprint: string,
): Promise<PublishResult> {
  const p = await preview(db, edition, chapterId);
  if (!p) return { ok: false, reason: "not found" };
  if (!p.text) return { ok: false, reason: "names" };
  if (p.text.fingerprint !== fingerprint) return { ok: false, reason: "changed" };

  const copy = { title: p.text.title, body_md: p.text.body, source_version: p.version };
  const { data: again, error: ue } = await db
    .from("published_chapters")
    .update({ ...copy, revised_at: new Date().toISOString() })
    .eq("chapter_id", chapterId)
    .eq("edition_id", edition.id)
    .select("position")
    .maybeSingle();
  if (ue) throw fail("republish", ue);
  if (again) {
    log.info("edition.republish", { userId: edition.user_id, position: again.position });
    return { ok: true, position: again.position as number, again: true };
  }

  const { data: row, error: pe } = await db.from("editions").select("next_position").eq("id", edition.id).single();
  if (pe) throw fail("position read", pe);
  const position = row.next_position as number;
  const { error: ie } = await db.from("published_chapters").insert({
    ...copy,
    user_id: edition.user_id,
    edition_id: edition.id,
    chapter_id: chapterId,
    position,
    kind: p.kind,
  });
  if (ie?.code === "23505") {
    // A second click racing the first: the chapter is already up. Anything
    // else that collided was a different chapter, and that one is not.
    const { data: up } = await db.from("published_chapters").select("position").eq("chapter_id", chapterId).maybeSingle();
    if (up) return { ok: true, position: up.position as number, again: true };
  }
  if (ie) throw fail("publish", ie);
  const { error: be } = await db.from("editions").update({ next_position: position + 1 }).eq("id", edition.id);
  if (be) throw fail("position advance", be);
  log.info("edition.publish", { userId: edition.user_id, position });
  return { ok: true, position, again: false };
}

export async function takeDown(db: SupabaseClient, edition: Edition, chapterId: string): Promise<void> {
  const { error } = await db.from("published_chapters").delete().eq("edition_id", edition.id).eq("chapter_id", chapterId);
  if (error) throw fail("take down", error);
  log.info("edition.takedown", { userId: edition.user_id });
}

/** For the writer alone: how many people follow, and what that has earned. Never who. */
export async function following(db: SupabaseClient, editionId: string): Promise<{ followers: number; creditCents: number }> {
  const { count, error } = await db
    .from("follows")
    .select("id", { count: "exact", head: true })
    .eq("edition_id", editionId);
  if (error) throw fail("follow count", error);
  // In pages: the API returns at most a thousand rows, and a total that
  // quietly stopped there would underpay someone.
  let creditCents = 0;
  for (let from = 0; ; from += 1000) {
    const { data, error: ce } = await db
      .from("member_credits")
      .select("cents")
      .eq("edition_id", editionId)
      .order("id")
      .range(from, from + 999);
    if (ce) throw fail("credit read", ce);
    creditCents += (data ?? []).reduce((s, r) => s + (r.cents as number), 0);
    if ((data ?? []).length < 1000) break;
  }
  return { followers: count ?? 0, creditCents };
}
