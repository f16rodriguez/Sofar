// Readers: an email address someone confirmed, and the writers they follow.
//
// No account and no password. A link proves the address, a cookie remembers
// it, and asking for the link again from another device is how you sign in
// there. Following is only recorded once the address is confirmed, so nobody
// can sign a stranger up for someone's life.
//
// Links carry ids, never an address: URLs end up in server logs.

import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sign, verifySigned } from "../email";
import { log } from "../log";

export interface Reader {
  id: string;
  email: string;
  confirmed_at: string | null;
  stripe_customer_id: string | null;
  member_status: string;
}

const READER = "id, email, confirmed_at, stripe_customer_id, member_status";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = 86_400;

export const READER_COOKIE = "sofar_reader";
export const READER_COOKIE_SECONDS = 365 * DAY;
const CONFIRM_SECONDS = 2 * DAY;

const seconds = (now: Date) => Math.floor(now.getTime() / 1000);

export function normaliseEmail(input: string): string | null {
  const email = input.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@<>",]+@[^\s@<>",]+\.[^\s@<>",]+$/.test(email) ? email : null;
}

/** For rate-limit keys: the limiter's table should not become a list of readers. */
export const hashed = (value: string): string => crypto.createHash("sha256").update(value).digest("hex").slice(0, 32);

// --- links and the cookie -------------------------------------------------------

export function confirmQuery(readerId: string, editionId: string, now = new Date()): string {
  const x = String(seconds(now) + CONFIRM_SECONDS);
  return new URLSearchParams({ r: readerId, e: editionId, x, t: sign(`follow:${readerId}:${editionId}:${x}`) }).toString();
}

export function verifyConfirm(q: { r?: string; e?: string; x?: string; t?: string }, now = new Date()): boolean {
  const { r = "", e = "", x = "", t = "" } = q;
  if (!UUID.test(r) || !UUID.test(e) || !/^\d+$/.test(x) || Number(x) < seconds(now)) return false;
  return verifySigned(`follow:${r}:${e}:${x}`, t);
}

export function stopQuery(readerId: string, editionId: string): string {
  return new URLSearchParams({ r: readerId, e: editionId, t: sign(`stop:${readerId}:${editionId}`) }).toString();
}

export function verifyStop(q: { r?: string; e?: string; t?: string }): boolean {
  const { r = "", e = "", t = "" } = q;
  return UUID.test(r) && UUID.test(e) && verifySigned(`stop:${r}:${e}`, t);
}

export function readerCookie(readerId: string, now = new Date()): string {
  const x = seconds(now) + READER_COOKIE_SECONDS;
  return `${readerId}.${x}.${sign(`reader:${readerId}:${x}`)}`;
}

export function readerIdFrom(cookie: string | undefined, now = new Date()): string | null {
  const [id = "", x = "", t = ""] = (cookie ?? "").split(".");
  if (!UUID.test(id) || !/^\d+$/.test(x) || Number(x) < seconds(now)) return null;
  return verifySigned(`reader:${id}:${x}`, t) ? id : null;
}

/** The reader behind a cookie, if they still exist and still have a confirmed address. */
export async function readerFrom(db: SupabaseClient, cookie: string | undefined): Promise<Reader | null> {
  const id = readerIdFrom(cookie);
  if (!id) return null;
  const { data, error } = await db.from("readers").select(READER).eq("id", id).maybeSingle();
  if (error) throw new Error(`reader read failed: ${error.code ?? error.message}`);
  return data?.confirmed_at ? (data as Reader) : null;
}

// --- following ------------------------------------------------------------------

/** The row a confirmation link points at. Says nothing about whether the address was already here. */
export async function ensureReader(db: SupabaseClient, email: string): Promise<string> {
  const { error } = await db.from("readers").upsert({ email }, { onConflict: "email", ignoreDuplicates: true });
  if (error) throw new Error(`reader create failed: ${error.code ?? error.message}`);
  const { data, error: re } = await db.from("readers").select("id").eq("email", email).single();
  if (re) throw new Error(`reader read failed: ${re.code ?? re.message}`);
  return data.id as string;
}

export async function confirmReader(db: SupabaseClient, readerId: string): Promise<boolean> {
  const { data, error } = await db
    .from("readers")
    .update({ confirmed_at: new Date().toISOString() })
    .eq("id", readerId)
    .select("id");
  if (error) throw new Error(`reader confirm failed: ${error.code ?? error.message}`);
  return (data ?? []).length > 0;
}

/** Follow from now on: what is already published is there to read, not news to be emailed. */
export async function follow(db: SupabaseClient, readerId: string, editionId: string): Promise<void> {
  const { data: newest, error } = await db
    .from("published_chapters")
    .select("position")
    .eq("edition_id", editionId)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`follow failed: ${error.code ?? error.message}`);
  const { error: fe } = await db
    .from("follows")
    .upsert(
      { reader_id: readerId, edition_id: editionId, notified_through: newest?.position ?? 0 },
      { onConflict: "reader_id,edition_id", ignoreDuplicates: true },
    );
  if (fe) throw new Error(`follow failed: ${fe.code ?? fe.message}`);
  log.info("reader.follow", { readerId, editionId });
}

export async function isFollowing(db: SupabaseClient, readerId: string, editionId: string): Promise<boolean> {
  const { data, error } = await db.from("follows").select("id").eq("reader_id", readerId).eq("edition_id", editionId).maybeSingle();
  if (error) throw new Error(`follow read failed: ${error.code ?? error.message}`);
  return Boolean(data);
}

/**
 * Stop following. Someone who follows nobody and has never paid has no reason
 * to be on file, so their address goes too. A paying member keeps their row:
 * it is what lets them reach Stripe to cancel.
 */
export async function unfollow(db: SupabaseClient, readerId: string, editionId: string): Promise<void> {
  const { error } = await db.from("follows").delete().eq("reader_id", readerId).eq("edition_id", editionId);
  if (error) throw new Error(`unfollow failed: ${error.code ?? error.message}`);
  const { count, error: ce } = await db.from("follows").select("id", { count: "exact", head: true }).eq("reader_id", readerId);
  if (ce) throw new Error(`unfollow count failed: ${ce.code ?? ce.message}`);
  if (count === 0) {
    const { error: de } = await db.from("readers").delete().eq("id", readerId).is("stripe_customer_id", null);
    if (de) throw new Error(`reader delete failed: ${de.code ?? de.message}`);
  }
  log.info("reader.stop", { readerId, editionId });
}

/** Addresses that were typed in and never confirmed, after a week. */
export async function forgetUnconfirmed(db: SupabaseClient, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - 7 * DAY * 1000).toISOString();
  const { data, error } = await db.from("readers").delete().is("confirmed_at", null).lt("created_at", cutoff).select("id");
  if (error) throw new Error(`unconfirmed cleanup failed: ${error.code ?? error.message}`);
  return (data ?? []).length;
}
