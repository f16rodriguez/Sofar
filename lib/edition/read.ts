// What the public pages read. Only published copies: nothing here can reach
// the private book, and a members-only body leaves this module only through
// openChapter, which decides first whether this reader may have it.

import type { SupabaseClient } from "@supabase/supabase-js";
import { isMember } from "./billing";
import type { Edition } from "./publish";
import type { Reader } from "./readers";

/** The first three of any writer are free. */
export const FREE_CHAPTERS = 3;

const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII", "XIV", "XV", "XVI", "XVII", "XVIII", "XIX", "XX"];

export interface Listed {
  position: number;
  /** "Prologue", "Interlude", or the numeral: counted among what is published, not in the private book. */
  label: string;
  numbered: boolean;
  title: string;
  free: boolean;
  publishedAt: string;
  revisedAt: string | null;
}

export async function openEdition(db: SupabaseClient, slug: string): Promise<Edition | null> {
  if (!/^[a-z0-9-]{3,60}$/.test(slug)) return null;
  const { data, error } = await db
    .from("editions")
    .select("id, user_id, slug, pen_name, line, status")
    .eq("slug", slug)
    .eq("status", "open")
    .maybeSingle();
  if (error) throw new Error(`edition read failed: ${error.code ?? error.message}`);
  return data as Edition | null;
}

/** In the order they were published. Free is the first three still up, so taking one down opens the next. */
export async function contents(db: SupabaseClient, editionId: string): Promise<Listed[]> {
  const { data, error } = await db
    .from("published_chapters")
    .select("position, kind, title, published_at, revised_at")
    .eq("edition_id", editionId)
    .order("position", { ascending: true });
  if (error) throw new Error(`contents read failed: ${error.code ?? error.message}`);
  let n = 0;
  return (data ?? []).map((c, i) => {
    const numbered = c.kind === "chapter";
    if (numbered) n += 1;
    return {
      position: c.position as number,
      label: numbered ? (ROMAN[n] ?? String(n)) : c.kind === "prologue" ? "Prologue" : "Interlude",
      numbered,
      title: c.title as string,
      free: i < FREE_CHAPTERS,
      publishedAt: c.published_at as string,
      revisedAt: c.revised_at as string | null,
    };
  });
}

export const paragraphs = (body: string): string[] =>
  body
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

export interface Opened {
  chapter: Listed;
  next: Listed | null;
  /** The whole chapter, or only its opening paragraph when locked. */
  text: string[];
  locked: boolean;
}

export async function openChapter(
  db: SupabaseClient,
  edition: Edition,
  position: number,
  who: { reader: Reader | null; writerId: string | null },
): Promise<Opened | null> {
  const list = await contents(db, edition.id);
  const at = list.findIndex((c) => c.position === position);
  if (at < 0) return null;
  const { data, error } = await db
    .from("published_chapters")
    .select("body_md")
    .eq("edition_id", edition.id)
    .eq("position", position)
    .maybeSingle();
  if (error) throw new Error(`published chapter read failed: ${error.code ?? error.message}`);
  if (!data) return null;
  const all = paragraphs(data.body_md as string);
  const locked = !list[at].free && !isMember(who.reader) && who.writerId !== edition.user_id;
  return { chapter: list[at], next: list[at + 1] ?? null, text: locked ? all.slice(0, 1) : all, locked };
}

/** Only our own reading pages; a "to" in a form or a URL is a suggestion, not a jump. */
export function readingPath(to: string | null | undefined): string | null {
  return to && /^\/read\/[a-z0-9-]{3,60}(?:\/\d{1,4})?$/.test(to) ? to : null;
}
